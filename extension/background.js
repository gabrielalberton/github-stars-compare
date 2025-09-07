chrome.runtime.onInstalled.addListener(() => {
  applyStarIcon();
});

chrome.runtime.onStartup.addListener(() => {
  applyStarIcon();
});

async function applyStarIcon() {
  try {
    const sizes = [16, 32, 48, 128];
    const images = {};
    for (const sz of sizes) {
      images[sz] = await generateStarImageData(sz);
    }
    chrome.action.setIcon({ imageData: images });
    // Clear any badge text if previously set
    chrome.action.setBadgeText({ text: '' });
  } catch (e) {
    // ignore
  }
}

async function generateStarImageData(size) {
  const c = new OffscreenCanvas(size, size);
  const ctx = c.getContext('2d');
  // Transparent background
  ctx.clearRect(0, 0, size, size);
  // Draw star polygon
  const cx = size / 2;
  const cy = size / 2;
  const spikes = 5;
  const outer = size * 0.45;
  const inner = size * 0.20;
  ctx.beginPath();
  let rot = Math.PI / 2 * 3;
  let x = cx;
  let y = cy - outer;
  ctx.moveTo(x, y);
  for (let i = 0; i < spikes; i++) {
    x = cx + Math.cos(rot) * outer;
    y = cy + Math.sin(rot) * outer;
    ctx.lineTo(x, y);
    rot += Math.PI / 5;

    x = cx + Math.cos(rot) * inner;
    y = cy + Math.sin(rot) * inner;
    ctx.lineTo(x, y);
    rot += Math.PI / 5;
  }
  ctx.lineTo(cx, cy - outer);
  ctx.closePath();
  ctx.fillStyle = '#FFD54A';
  ctx.strokeStyle = '#F5C30B';
  ctx.lineWidth = Math.max(1, Math.floor(size * 0.06));
  ctx.fill();
  ctx.stroke();

  return ctx.getImageData(0, 0, size, size);
}
