export type PlaybackSurface = {
  key: string;
  ready: Promise<void>;
  prepare?(): Promise<void>;
  cancelPreparation?(): Promise<void>;
  grant(): void;
  revoke(): Promise<void>;
};

// New audio starts only after the previous surface acknowledges silence.
export class ExclusivePlayback {
  private owner: PlaybackSurface | null = null;
  private desired: string | null = null;
  private generation = 0;
  private pending: Promise<void> = Promise.resolve();
  private changed = new Set<() => void>();
  private notify() { [...this.changed].forEach(wake => wake()); this.changed.clear(); }
  claim(surface: PlaybackSurface): Promise<void> {
    this.desired = surface.key;
    const generation = ++this.generation;
    this.notify();
    return this.enqueue(async () => {
      if (generation !== this.generation) return;
      if (this.owner && this.owner.key !== surface.key) {
        await this.owner.revoke();
        this.owner = null;
      }
      await new Promise<void>(resolve => {
        const wake = () => { this.changed.delete(wake); resolve(); };
        this.changed.add(wake);
        void surface.ready.then(wake);
      });
      if (generation !== this.generation || this.desired !== surface.key) return;
      if (this.owner?.key !== surface.key) {
        await surface.prepare?.();
        // Preparation can resume a natively suspended surface. A swipe that
        // overtakes that resume must suspend it again before another grant.
        if (generation !== this.generation || this.desired !== surface.key) {
          await surface.cancelPreparation?.();
          return;
        }
      }
      if (generation !== this.generation || this.desired !== surface.key) return;
      surface.grant();
      this.owner = surface;
    });
  }
  release(key: string): Promise<void> {
    if (this.desired === key) { this.desired = null; ++this.generation; this.notify(); }
    return this.enqueue(async () => {
      if (this.owner?.key === key) {
        await this.owner.revoke();
        this.owner = null;
      }
    });
  }
  // Screen replacement must wait for silence while its WebView still exists.
  // This path is only used by navigation, never by a swipe handoff.
  stopForNavigation(): Promise<void> {
    this.desired = null;
    ++this.generation;
    this.notify();
    return this.enqueue(async () => {
      if (this.owner) {
        await this.owner.revoke();
        this.owner = null;
      }
    });
  }
  private enqueue(action: () => Promise<void>): Promise<void> {
    const result = this.pending.catch(() => {}).then(action);
    this.pending = result;
    return result;
  }
}
export const exclusivePlayback = new ExclusivePlayback();
