export function playerLoading(id) {
  return `<span id="${id}-mark" aria-hidden="true"><i></i><i></i><i></i></span>
<style>
#${id}-mark{display:none;position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);gap:5px;pointer-events:none}
#${id}[data-loading]{clip-path:inset(50%)}
#${id}[data-loading] + #${id}-mark{display:flex}
#${id}-mark i{width:7px;height:7px;border-radius:50%;background:#46d6c5;animation:islamyfit-loading-pulse .84s ease-in-out infinite}
#${id}-mark i:nth-child(2){background:#fff;animation-delay:.14s}
#${id}-mark i:nth-child(3){background:#e5d4a5;animation-delay:.28s}
@keyframes islamyfit-loading-pulse{0%,65%,100%{opacity:.45}28%{opacity:1}}
@media(prefers-reduced-motion:reduce){#${id}-mark i{animation:none}}
</style>`;
}
