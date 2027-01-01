#!/usr/bin/env python3
"""CSV（自作キュレーション表）→ GeoJSON 変換（Step 2 設計の実装）。

設計の正本: docs/02-design.md
- 変換はこのスクリプトの1回の実行で完結する（加工1ステップ）
- 必須項目チェック＋値域チェックを行い、エラーがあれば変換を止める
- personal_note に表現ルール（要件7.）の禁止語があればエラーにする
使い方: python3 tools/build_geojson.py [入力CSV] [出力GeoJSON]
"""
import csv
import json
import sys

QUALITIES = [
    "単純温泉", "塩化物泉", "炭酸水素塩泉", "硫酸塩泉", "二酸化炭素泉",
    "含鉄泉", "酸性泉", "含よう素泉", "硫黄泉", "放射能泉",
    "泉質未確認", "泉質名なし",
]
REQUIRED = [
    "onsen_area", "prefecture", "municipality", "lat", "lon", "coord_source",
    "spring_qualities", "representative_quality", "official_quality_name",
    "source_type", "source_title", "source_url", "checked_date",
    "confidence",
]
# selection_metric / metric_value / metric_year / metric_source_url は県別上位5の
# 選定指標を記録する任意列（2026-12-29 追加）。定性選定や対象外の地では空がありうる
# visited / personal_note は「本人が行った」拡張用の任意列（2026-12-29 方針変更）
# 要件7. 表現ルールの禁止語（personal_note への混入チェック用）
BANNED_WORDS = [
    "効く", "治る", "治り", "美肌", "改善する", "若返る", "に良い", "向け",
    "効能", "効果がある", "効果的", "一番体に", "より効",
]


def main():
    src = sys.argv[1] if len(sys.argv) > 1 else "data/onsen-quality.csv"
    dst = sys.argv[2] if len(sys.argv) > 2 else "src/data/onsen-quality.geojson"
    errors = []
    features = []
    with open(src, encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    for i, row in enumerate(rows, start=2):
        label = f"行{i}（{row.get('onsen_area', '?')}）"
        for col in REQUIRED:
            if not (row.get(col) or "").strip():
                errors.append(f"{label}: 必須項目 {col} が空")
        qualities = [q.strip() for q in (row.get("spring_qualities") or "").split("|") if q.strip()]
        for q in qualities:
            if q not in QUALITIES:
                errors.append(f"{label}: 泉質コード {q} が10区分＋2カテゴリにない")
        rep = (row.get("representative_quality") or "").strip()
        if rep and rep not in qualities:
            errors.append(f"{label}: 代表泉質 {rep} が泉質配列に含まれない")
        try:
            lat = float(row["lat"]); lon = float(row["lon"])
            if not (24.0 <= lat <= 46.0 and 122.0 <= lon <= 154.0):
                errors.append(f"{label}: 座標が日本の範囲外（{lat}, {lon}）")
        except (TypeError, ValueError):
            errors.append(f"{label}: 緯度経度が数値でない")
            continue
        note = row.get("personal_note") or ""
        for w in BANNED_WORDS:
            if w in note:
                errors.append(f"{label}: personal_note に禁止語「{w}」が含まれる（要件7.）")
        if errors:
            continue
        props = {k: (v if v is not None else "") for k, v in row.items()}
        props["spring_qualities"] = qualities
        props["quality_count"] = len(qualities)
        features.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [lon, lat]},
            "properties": props,
        })
    if errors:
        print("変換エラー（GeoJSONは出力しません）:", file=sys.stderr)
        for e in errors:
            print(" -", e, file=sys.stderr)
        return 1
    geojson = {"type": "FeatureCollection", "features": features}
    with open(dst, "w", encoding="utf-8") as f:
        json.dump(geojson, f, ensure_ascii=False, indent=2)
    print(f"OK: {len(features)}件を {dst} に出力")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
