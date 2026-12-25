// ==================== 逻辑视口（供手机「自动横屏」CSS 旋转伪横屏使用） ====================
// 手机竖握打开时，整页由 CSS rotate(90deg) 顺时针旋转成横屏布局（<html> 带 .phone.rotate90）：
//   逻辑视口（页面内容自己的坐标系）= 宽 window.innerHeight × 高 window.innerWidth
//   rotate(90deg) 顺时针映射：local(x, y) → screen(−y, x)，即屏幕增量 (sx, sy) → 逻辑增量 (sy, −sx)
// 渲染尺寸 / 相机宽高比 / 边缘箭头 / 表情气泡 / 摇杆与滑屏坐标都必须走这里的 view 与 screenDeltaToLocal，
// 不要直接用 window.innerWidth / window.innerHeight（它们在伪横屏下是物理竖屏的宽高）。
export const view = {
  w: window.innerWidth,
  h: window.innerHeight,
  rotated: false,
};

// rotated=true 表示当前页面被 rotate(90deg) 伪横屏
export function setView(rotated) {
  view.rotated = !!rotated;
  view.w = view.rotated ? window.innerHeight : window.innerWidth;
  view.h = view.rotated ? window.innerWidth : window.innerHeight;
}

// 屏幕坐标增量 → 逻辑视口（页面内容坐标）增量
export function screenDeltaToLocal(dx, dy) {
  return view.rotated ? [dy, -dx] : [dx, dy];
}