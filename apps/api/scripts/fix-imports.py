#!/usr/bin/env python3
"""Repair relative imports after the module move: any specifier that no longer
resolves is matched against the unique file in src/ whose path ends with the
same tail, and rewritten relative to the importing file. One-shot helper."""
import os
import re
import sys

SPEC = re.compile(r"""(?P<pre>\bfrom\s*|\bimport\s*\(\s*)(?P<q>['"])(?P<path>\.{1,2}/[^'"]+)(?P=q)""")


def norm(path: str) -> str:
    return os.path.normpath(path).replace(os.sep, "/")


def ts_files() -> list[str]:
    out = []
    for root in ("src", "test", "prisma"):
        for dirpath, _dirs, names in os.walk(root):
            for name in names:
                if name.endswith(".ts"):
                    out.append(norm(os.path.join(dirpath, name)))
    return out


def main() -> int:
    all_files = ts_files()
    src_files = [f for f in all_files if f.startswith("src/")]
    unresolved: list[str] = []
    fixed = 0

    for path in all_files:
        text = open(path, encoding="utf-8").read()

        def swap(match: re.Match, path=path) -> str:
            spec = match.group("path")
            target = norm(os.path.join(os.path.dirname(path), spec))
            as_ts = target[:-3] + ".ts" if target.endswith(".js") else target
            if os.path.exists(as_ts):
                return match.group(0)
            tail = spec.lstrip("./")
            tail = tail[:-3] + ".ts" if tail.endswith(".js") else tail
            hits = [f for f in src_files if f.endswith(tail)]
            if len(hits) != 1:
                unresolved.append(f"{path}: {spec} -> {len(hits)} candidates")
                return match.group(0)
            rel = os.path.relpath(hits[0], os.path.dirname(path)).replace(os.sep, "/")
            if not rel.startswith("."):
                rel = "./" + rel
            if rel.endswith(".ts"):
                rel = rel[:-3] + ".js"
            return f"{match.group('pre')}{match.group('q')}{rel}{match.group('q')}"

        updated = SPEC.sub(swap, text)
        if updated != text:
            open(path, "w", encoding="utf-8").write(updated)
            fixed += 1

    print(f"fixed imports in {fixed} files")
    for line in unresolved:
        print("  unresolved:", line)
    return 0 if not unresolved else 1


if __name__ == "__main__":
    sys.exit(main())
