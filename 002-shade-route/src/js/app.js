// shade-route 本体: 地図・影・ルート採点の配線
import { sunPositionJST } from "./sun.js";
import { makeProjection, buildShadows, shadeRatePoints, resample } from "./shadow.js";

const CENTER = [139.7671, 35.6812]; // 東京駅
// 選べる地点（駅＋ランドマーク）。座標は駅のおおよその位置（Directions が道路にスナップするため、この精度で足りる）
const POINTS = {
  tokyo: { name: "東京駅", coord: [139.7671, 35.6812] },
  yurakucho: { name: "有楽町駅", coord: [139.7633, 35.6751] },
  otemachi: { name: "大手町駅", coord: [139.7660, 35.6855] },
  nihonbashi: { name: "日本橋", coord: [139.7744, 35.6819] },
  otemon: { name: "皇居東御苑・大手門", coord: [139.7668, 35.6866] },
  kyoubashi: { name: "京橋駅", coord: [139.7697, 35.6767] },
  nijubashimae: { name: "二重橋前駅", coord: [139.7622, 35.6797] },
  kanda: { name: "神田駅", coord: [139.7707, 35.6917] },
  ginza: { name: "銀座駅", coord: [139.7637, 35.6717] },
  hibiya: { name: "日比谷駅", coord: [139.7595, 35.6748] },
  ginza1: { name: "銀座一丁目駅", coord: [139.7678, 35.6748] },
  takaracho: { name: "宝町駅", coord: [139.7723, 35.6754] },
  hatchobori: { name: "八丁堀駅", coord: [139.7780, 35.6742] },
  shinnihonbashi: { name: "新日本橋駅", coord: [139.7740, 35.6880] },
  mitsukoshimae: { name: "三越前駅", coord: [139.7745, 35.6863] },
  iwamotocho: { name: "岩本町駅", coord: [139.7760, 35.6920] },
};
const DATA_BBOX = [139.7559, 35.6700, 139.7783, 35.6924]; // 建物データの範囲（lon_min, lat_min, lon_max, lat_max）
const DATE = { year: 2026, month: 8, day: 1 }; // 夏の代表日
const MAX_SHADOW_LEN = 3500; // 対象範囲 bbox の対角相当（設計のクリップ上限）

const token = window.SHADE_CONFIG && window.SHADE_CONFIG.MAPBOX_TOKEN;
const proj = makeProjection(CENTER[0], CENTER[1]);

let buildingsXY = [];
let excludedCount = 0;
let shadows = null;
let sunMode = "normal"; // "normal"（高度5度以上）/ "low"（0〜5度）/ "night"（日没後）
let startKey = "tokyo";
let goalKey = "yurakucho";
let freeMode = false;
let freeStart = null; // 自由指定モードの出発地 [lon, lat]
let freeGoal = null; // 自由指定モードの目的地 [lon, lat]
let startMarker = null;
let goalMarker = null;
let routes = []; // {geometry: [[lon,lat]...], distance, duration}
let step = 16;

// データ範囲をローカル平面（m）の矩形に変換したもの（カバー率の判定用）
const BBOX_XY = (() => {
  const [ax, ay] = makeProjection(CENTER[0], CENTER[1]).toXY([DATA_BBOX[0], DATA_BBOX[1]]);
  const [bx, by] = makeProjection(CENTER[0], CENTER[1]).toXY([DATA_BBOX[2], DATA_BBOX[3]]);
  return { minX: Math.min(ax, bx), maxX: Math.max(ax, bx), minY: Math.min(ay, by), maxY: Math.max(ay, by) };
})();

function endpoints() {
  if (freeMode && freeStart && freeGoal) return { from: freeStart, to: freeGoal };
  return { from: POINTS[startKey].coord, to: POINTS[goalKey].coord };
}

const $ = (id) => document.getElementById(id);

function fmtHour(stepIdx) {
  const h = 7 + stepIdx * 0.5;
  return `${Math.floor(h)}:${h % 1 ? "30" : "00"}`;
}

function currentSun() {
  const h = 7 + step * 0.5;
  return sunPositionJST(DATE.year, DATE.month, DATE.day, Math.floor(h), h % 1 ? 30 : 0, CENTER[1], CENTER[0]);
}

function shadowGeoJSON() {
  if (sunMode === "night" || !shadows) return { type: "FeatureCollection", features: [] };
  const features = [];
  for (const s of shadows) {
    for (const poly of s.polys) {
      features.push({
        type: "Feature",
        properties: {},
        geometry: { type: "Polygon", coordinates: [poly.map((p) => proj.toLonLat(p))] },
      });
    }
  }
  return { type: "FeatureCollection", features };
}

function refreshShadows() {
  const sun = currentSun();
  // 時刻の扱いは 3 区分（2026-12-29 本人判断）: 高度 5 度以上は通常計算／0〜5 度は影を出すが日陰率は「ほぼ100%」の
  // 定性表示にする（影が長くなりすぎて数値が当てにならないため）／日没後は影なしで日陰率 100%
  sunMode = sun.elevation < 0 ? "night" : sun.elevation < 5 ? "low" : "normal";
  $("time-label").textContent = fmtHour(step);
  $("sun-label").textContent = sunMode === "night" ? "" : `太陽高度 ${sun.elevation.toFixed(0)}°`;
  const note = $("sun-note");
  if (sunMode === "low") {
    note.textContent = "🌇 太陽が低く、ほとんどが影になります。";
    note.style.display = "block";
  } else if (sunMode === "night") {
    note.textContent = "🌙 日没後です。太陽が出ていないため、直射日光はありません。";
    note.style.display = "block";
  } else {
    note.style.display = "none";
  }
  const t0 = performance.now();
  shadows = sunMode === "night" ? null : buildShadows(buildingsXY, sun.elevation, sun.azimuth, MAX_SHADOW_LEN);
  const ms = performance.now() - t0;
  if (ms > 1000) console.warn(`影の再計算に ${ms.toFixed(0)}ms（目安 1 秒超: 事前計算方式への切替を検討）`);
  if (window.__map && window.__map.getSource("shadows")) {
    window.__map.getSource("shadows").setData(shadowGeoJSON());
  }
  scoreRoutes();
}

function scoreRoutes() {
  const cards = $("cards");
  cards.innerHTML = "";
  if (!routes.length) return;
  const scored = routes.map((r) => {
    // 日陰率はデータ範囲内の点だけで計算し、範囲内の割合（カバー率）を併記する（範囲外は影データがないため）
    const pts = resample(r.geometry.map((c) => proj.toXY(c)), 10);
    const inside = pts.filter((p) => p[0] >= BBOX_XY.minX && p[0] <= BBOX_XY.maxX && p[1] >= BBOX_XY.minY && p[1] <= BBOX_XY.maxY);
    const coverage = pts.length ? inside.length / pts.length : 0;
    return {
      ...r,
      coverage,
      // low は定性表示（"low"）、night は 100。通常時のみ実計算する。範囲内の点が無ければ出さない
      rate:
        inside.length === 0 ? null
        : sunMode === "low" ? "low"
        : sunMode === "night" ? 100
        : !shadows ? null
        : shadeRatePoints(inside, shadows),
    };
  });
  let best = -1;
  if (sunMode === "normal") {
    best = 0;
    for (let i = 1; i < scored.length; i++) {
      const a = scored[i], b = scored[best];
      if (a.rate > b.rate + 0.5 || (Math.abs(a.rate - b.rate) < 1 && a.duration < b.duration)) best = i;
    }
  }
  scored.forEach((r, i) => {
    const div = document.createElement("div");
    div.className = "card" + (i === best ? " recommended" : "");
    const dist = r.distance >= 1000 ? `${(r.distance / 1000).toFixed(1)}km` : `${Math.round(r.distance)}m`;
    const mins = Math.max(1, Math.round(r.duration / 60));
    const rateLabel = r.coverage < 0.999 ? "日陰率（データ範囲内）" : "日陰率";
    const coverageNote = r.coverage < 0.999 ? `・範囲内の割合 ${Math.round(r.coverage * 100)}%` : "";
    div.innerHTML =
      `候補${i + 1} <span class="rate">${rateLabel} ${r.rate === null ? "—" : r.rate === "low" ? "ほぼ100%" : r.rate + "%"}</span>` +
      (i === best ? '<span class="badge">いちばん日陰</span>' : "") +
      `<br><span class="meta">${dist}・徒歩 ${mins}分${coverageNote}</span>`;
    cards.appendChild(div);
  });
  if (window.__map && window.__map.getSource("routes")) {
    window.__map.getSource("routes").setData({
      type: "FeatureCollection",
      features: scored.map((r, i) => ({
        type: "Feature",
        properties: { best: i === best ? 1 : 0 },
        geometry: { type: "LineString", coordinates: r.geometry },
      })),
    });
  }
}

function fetchCurrent() {
  const { from, to } = endpoints();
  if (from[0] === to[0] && from[1] === to[1]) {
    routes = [];
    scoreRoutes();
    $("route-error").style.display = "block";
    $("route-error").textContent = "⚠️ 出発地と目的地が同じです。別の地点を選んでください。";
    return;
  }
  fetchRoutes(from, to);
}

async function fetchRoutes(from, to) {
  $("loading").style.display = "block";
  $("route-error").style.display = "none";
  routes = [];
  scoreRoutes();
  try {
    const url =
      `https://api.mapbox.com/directions/v5/mapbox/walking/` +
      `${from[0]},${from[1]};${to[0]},${to[1]}` +
      `?alternatives=true&geometries=geojson&overview=full&access_token=${encodeURIComponent(token)}`;
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    if (data.code !== "Ok" || !data.routes || !data.routes.length) throw new Error(data.code || "no routes");
    // 結果はこのページのメモリ内だけで保持し、保存・キャッシュはしない（Mapbox Terms 対応、設計 D10）
    routes = data.routes.slice(0, 3).map((r) => ({
      geometry: r.geometry.coordinates,
      distance: r.distance,
      duration: r.duration,
    }));
    $("loading").style.display = "none";
    scoreRoutes();
  } catch (e) {
    console.error(e);
    $("loading").style.display = "none";
    $("route-error").style.display = "block";
    routes = [];
    scoreRoutes();
  }
}

async function init() {
  // 出発地・目的地のセレクトを地点リストから作る
  for (const id of ["start-select", "goal-select"]) {
    const sel = $(id);
    for (const [key, p] of Object.entries(POINTS)) {
      const o = document.createElement("option");
      o.value = key;
      o.textContent = p.name;
      sel.appendChild(o);
    }
  }
  $("start-select").value = startKey;
  $("goal-select").value = goalKey;
  $("start-select").addEventListener("change", (e) => { startKey = e.target.value; fetchCurrent(); });
  $("goal-select").addEventListener("change", (e) => { goalKey = e.target.value; fetchCurrent(); });
  $("swap").addEventListener("click", () => {
    if (freeMode) {
      [freeStart, freeGoal] = [freeGoal, freeStart];
      if (startMarker && goalMarker) {
        startMarker.setLngLat(freeStart);
        goalMarker.setLngLat(freeGoal);
      }
    } else {
      [startKey, goalKey] = [goalKey, startKey];
      $("start-select").value = startKey;
      $("goal-select").value = goalKey;
    }
    fetchCurrent();
  });
  $("free-toggle").addEventListener("change", (e) => {
    freeMode = e.target.checked;
    $("free-controls").style.display = freeMode ? "block" : "none";
    if (freeMode) {
      const { from, to } = { from: POINTS[startKey].coord, to: POINTS[goalKey].coord };
      freeStart = [...from];
      freeGoal = [...to];
      if (startMarker && goalMarker) {
        startMarker.setLngLat(freeStart).addTo(window.__map);
        goalMarker.setLngLat(freeGoal).addTo(window.__map);
      }
    } else if (startMarker && goalMarker) {
      startMarker.remove();
      goalMarker.remove();
    }
    fetchCurrent();
  });
  $("time").addEventListener("input", (e) => {
    step = +e.target.value;
    refreshShadows();
  });

  // 建物データ
  try {
    const resp = await fetch("data/buildings.geojson");
    const gj = await resp.json();
    buildingsXY = gj.features.map((f) => ({
      ring: f.geometry.coordinates[0].map((c) => proj.toXY(c)),
      height: f.properties.height,
    }));
    try {
      const meta = await (await fetch("data/meta.json")).json();
      excludedCount = meta.excludedNoHeight || 0;
    } catch { /* メタが無くても本体は動かす */ }
  } catch (e) {
    console.error(e);
    $("route-error").style.display = "block";
    $("route-error").textContent = "⚠️ 建物データを読み込めませんでした。再読み込みしてください。";
    return;
  }
  $("excluded-count").textContent = excludedCount;

  if (!token || token.includes("ここに")) {
    $("route-error").style.display = "block";
    $("route-error").textContent =
      "⚠️ Mapbox のパブリックトークンが未設定です。src/config.example.js を config.js にコピーして、URL 制限つきパブリックトークンを入れてください。";
    refreshShadows();
    return;
  }

  mapboxgl.accessToken = token;
  const map = new mapboxgl.Map({
    container: "map",
    style: "mapbox://styles/mapbox/streets-v12",
    center: CENTER,
    zoom: 14.3,
    pitch: 45,
    attributionControl: { compact: true },
  });
  window.__map = map;
  map.on("load", () => {
    map.addSource("buildings", { type: "geojson", data: "data/buildings.geojson" });
    map.addLayer({
      id: "buildings-3d",
      source: "buildings",
      type: "fill-extrusion",
      paint: {
        "fill-extrusion-color": "#9aa7bd",
        "fill-extrusion-height": ["get", "height"],
        "fill-extrusion-base": 0,
        "fill-extrusion-opacity": 0.85,
      },
    });
    map.addSource("shadows", { type: "geojson", data: shadowGeoJSON() });
    map.addLayer(
      {
        id: "shadows-fill",
        source: "shadows",
        type: "fill",
        paint: { "fill-color": "#28325a", "fill-opacity": 0.30 },
      },
      "buildings-3d"
    );
    map.addSource("routes", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({
      id: "routes-line",
      source: "routes",
      type: "line",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": ["case", ["==", ["get", "best"], 1], "#e8871e", "#7a86a0"],
        "line-width": ["case", ["==", ["get", "best"], 1], 6, 3.5],
        "line-opacity": 0.9,
      },
    });
    for (const p of Object.values(POINTS)) {
      new mapboxgl.Marker({ color: "#718096", scale: 0.8 }).setLngLat(p.coord).setPopup(new mapboxgl.Popup().setText(p.name)).addTo(map);
    }
    // 自由指定モード用のドラッグ可能マーカー（トグル ON の時だけ地図に出す）
    startMarker = new mapboxgl.Marker({ color: "#2b6cb0", draggable: true });
    goalMarker = new mapboxgl.Marker({ color: "#c53030", draggable: true });
    const onDragEnd = () => {
      const s = startMarker.getLngLat();
      const g = goalMarker.getLngLat();
      freeStart = [s.lng, s.lat];
      freeGoal = [g.lng, g.lat];
      fetchCurrent();
    };
    startMarker.on("dragend", onDragEnd);
    goalMarker.on("dragend", onDragEnd);
    map.on("click", (e) => {
      if (!freeMode) return;
      const target = document.querySelector('input[name="place-target"]:checked').value;
      const coord = [e.lngLat.lng, e.lngLat.lat];
      if (target === "start") {
        freeStart = coord;
        startMarker.setLngLat(coord);
      } else {
        freeGoal = coord;
        goalMarker.setLngLat(coord);
      }
      fetchCurrent();
    });
    refreshShadows();
    fetchCurrent();
  });
  map.on("error", (e) => {
    console.error(e.error);
  });
}

init();
