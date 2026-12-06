import test from 'node:test';
import assert from 'node:assert/strict';
import {setFullscreen,isFullscreen,subscribeFullscreen} from '../../../apps/mobile/src/lib/fullscreen-mode.ts';
import {setFloatingPlayback,isFloatingPlayback,subscribeFloatingPlayback} from '../../../apps/mobile/src/lib/floating-playback.ts';
for(const [name,set,get,subscribe] of [['fullscreen',setFullscreen,isFullscreen,subscribeFullscreen],['floating',setFloatingPlayback,isFloatingPlayback,subscribeFloatingPlayback]]) {
 test(`${name} notifies once when a React subscriber resubscribes during notification`,()=>{
  set(false);let calls=0,unsubscribe;
  const listener=()=>{if(++calls>2)throw new Error('Notification loop freezes native controls');unsubscribe();unsubscribe=subscribe(listener)};
  unsubscribe=subscribe(listener);
  try{set(true);assert.equal(get(),true);assert.equal(calls,1);set(false);assert.equal(get(),false);assert.equal(calls,2)}finally{unsubscribe();set(false)}
 });
}
