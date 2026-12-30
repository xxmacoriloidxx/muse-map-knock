// 影ポリゴンの生成と日陰率の採点（ローカルメートル平面で計算）

const M_PER_DEG_LAT = 111320;
const RAD = Math.PI / 180;

export function makeProjection(centerLon, centerLat) {
  const kx = M_PER_DEG_LAT * Math.cos(centerLat * RAD);
  return {
    toXY: ([lon, lat]) => [(lon - centerLon) * kx, (lat - centerLat) * M_PER_DEG_LAT],
    toLonLat: ([x, y]) => [centerLon + x / kx, centerLat + y / M_PER_DEG_LAT],
  };
}

// 建物フットプリント（XY リング）と高さから影ポリゴン群を作る。
// 影は「フットプリント」「投影先フットプリント」「各辺の四角形」の集合で表す（union はしない）。
export function shadowPolygons(ringXY, height, elevationDeg, azimuthDeg, maxLen) {
  const L = Math.min(height / Math.tan(elevationDeg * RAD), maxLen);
  // 太陽方位の反対方向へ投影（方位角: 北0・東90）
  const dx = -Math.sin(azimuthDeg * RAD) * L;
  const dy = -Math.cos(azimuthDeg * RAD) * L;
  const shifted = ringXY.map(([x, y]) => [x + dx, y + dy]);
  const polys = [ringXY, shifted];
  const n = ringXY.length;
  for (let i = 0; i < n; i++) {
    const a = ringXY[i];
    const b = ringXY[(i + 1) % n];
    const a2 = shifted[i];
    const b2 = shifted[(i + 1) % n];
    polys.push([a, b, b2, a2]);
  }
  return polys;
}

export function pointInPolygon([px, py], poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function bboxOf(polys) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const poly of polys)
    for (const [x, y] of poly) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  return [minX, minY, maxX, maxY];
}

// 建物データ（XY 化済み）から時刻に対する影の集合を作る
export function buildShadows(buildingsXY, elevationDeg, azimuthDeg, maxLen) {
  return buildingsXY.map((b) => {
    const polys = shadowPolygons(b.ring, b.height, elevationDeg, azimuthDeg, maxLen);
    return { polys, bbox: bboxOf(polys) };
  });
}

export function isShaded([px, py], shadows) {
  for (const s of shadows) {
    const [minX, minY, maxX, maxY] = s.bbox;
    if (px < minX || px > maxX || py < minY || py > maxY) continue;
    for (const poly of s.polys) {
      if (pointInPolygon([px, py], poly)) return true;
    }
  }
  return false;
}

// ルート（XY の点列）を約 stepM 間隔に再サンプリングする
export function resample(routeXY, stepM = 10) {
  const pts = [];
  let acc = 0;
  for (let i = 0; i < routeXY.length - 1; i++) {
    const [x1, y1] = routeXY[i];
    const [x2, y2] = routeXY[i + 1];
    const segLen = Math.hypot(x2 - x1, y2 - y1);
    let d = stepM - acc;
    while (d < segLen) {
      const r = d / segLen;
      pts.push([x1 + (x2 - x1) * r, y1 + (y2 - y1) * r]);
      d += stepM;
    }
    acc = (acc + segLen) % stepM;
  }
  pts.push(routeXY[routeXY.length - 1]);
  return pts;
}

// 日陰率（整数 %）: 再サンプリング点のうち影の中にある点の割合
export function shadeRate(routeXY, shadows, stepM = 10) {
  const pts = resample(routeXY, stepM);
  if (!pts.length) return 0;
  return shadeRatePoints(pts, shadows);
}

// 点列に対する日陰率（整数 %）: 渡された点のうち影の中にある点の割合。
// データ範囲内の点だけに絞って採点する用途（カバー率との併用）で使う
export function shadeRatePoints(pts, shadows) {
  if (!pts.length) return 0;
  let shaded = 0;
  for (const p of pts) if (isShaded(p, shadows)) shaded++;
  return Math.round((shaded / pts.length) * 100);
}
