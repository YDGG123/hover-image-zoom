#!/usr/bin/env python3
"""
把探针实测结果转成脚本可导入的本地规则包。

只导出「实测确实把图变大了」的那几条规则，不做全量搬运——没被验证的规则不进包，
避免把无效规则塞进用户手里。

输出格式对应脚本「配置面板 → 换图规则 → 我的规则 → 导入本地规则包」：
  { "kind": "user-rule-pack", "name": "...", "rules": [
      {"domain", "phase", "pattern", "flags", "replace", "label"} ] }

用法：
  python3 tools/live-check/make-user-pack.py \
    --result /path/retest.json --out /path/pack.json --name "本地自用规则"
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone, timedelta
from pathlib import Path

CST = timezone(timedelta(hours=8))
ROOT = Path(__file__).resolve().parents[2]


def load_site_rules(rules_dir: Path, domain: str) -> dict | None:
    for base in (rules_dir / "pilot", rules_dir):
        p = base / f"{domain}.json"
        if p.exists():
            try:
                return json.loads(p.read_text(encoding="utf-8"))
            except Exception:  # noqa: BLE001
                return None
    return None


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--result", required=True, help="探针产出的 json")
    ap.add_argument("--out", required=True, help="生成的规则包路径")
    ap.add_argument("--name", default="本地规则包", help="规则包名称")
    ap.add_argument("--rules-dir", default=str(ROOT / "rules"))
    ap.add_argument("--min-wins", type=int, default=1, help="至少几张图变大才收（默认 1）")
    ap.add_argument("--only", nargs="*", help="只处理这些域名")
    args = ap.parse_args()

    rules_dir = Path(args.rules_dir)
    data = json.loads(Path(args.result).read_text(encoding="utf-8"))
    recs = data.get("results") or []

    out_rules, used_domains, skipped = [], [], []
    for rec in recs:
        domain = rec.get("domain")
        if not domain:
            continue
        if args.only and domain not in args.only:
            continue
        wins = [s for s in (rec.get("samples") or []) if s.get("bigger")]
        if len(wins) < args.min_wins:
            continue
        rule_ids = {s.get("rule") for s in wins if s.get("rule")}
        site = load_site_rules(rules_dir, domain)
        if not site:
            skipped.append((domain, "没有规则文件"))
            continue
        added = 0
        for phase in ("hd", "clean"):
            for rule in site.get(phase) or []:
                key = rule.get("id") or rule.get("name") or ""
                if key not in rule_ids:
                    continue
                for step in rule.get("steps") or []:
                    if not step or not step[0]:
                        continue
                    pattern = str(step[0])
                    flags = str(step[1] or "")
                    replace = "" if len(step) < 3 or step[2] is None else str(step[2])
                    out_rules.append({
                        "domain": domain,
                        "phase": phase,
                        "pattern": pattern,
                        "flags": flags,
                        "replace": replace,
                        "label": str(rule.get("name") or "")[:60],
                    })
                    added += 1
        if added:
            used_domains.append((domain, len(wins), len(rec.get("samples") or [])))
        else:
            skipped.append((domain, "实测变大的规则在规则文件里没找到"))

    pack = {
        "kind": "user-rule-pack",
        "name": args.name,
        "generatedAt": datetime.now(CST).isoformat(timespec="seconds"),
        "source": "hovervista-live-probe",
        "note": "由真实页面实测生成，只含实测确认能拿到更大图的规则。",
        "rules": out_rules,
    }
    Path(args.out).write_text(json.dumps(pack, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(f"规则包：{args.out}")
    print(f"  站点 {len(used_domains)} 个，规则 {len(out_rules)} 条")
    for d, w, t in used_domains:
        print(f"    {d:24} 变大 {w}/{t}")
    for d, why in skipped:
        print(f"  跳过 {d:20} {why}")
    if not out_rules:
        print("  ⚠ 一条规则都没生成，检查 --min-wins 或结果文件")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())