#!/usr/bin/env python3
"""Drop imported names a file never uses (handles multi-line blocks and `type` specifiers)."""
import re
import sys

IMPORT = re.compile(r"^import\s+(type\s+)?\{([^}]*)\}\s+from\s+(['\"][^'\"]+['\"]);", re.S | re.M)


def prune_text(text: str) -> str:
    body = IMPORT.sub("", text)

    def rebuild(m: re.Match) -> str:
        is_type, names, source = m.groups()
        kept = []
        for name in [n.strip() for n in names.split(",") if n.strip()]:
            ident = name.split(" as ")[-1].strip().removeprefix("type ").strip()
            if re.search(rf"\b{re.escape(ident)}\b", body):
                kept.append(name)
        if not kept:
            return ""
        return f"import {'type ' if is_type else ''}{{ {', '.join(kept)} }} from {source};"

    return IMPORT.sub(rebuild, text)


def main() -> int:
    for path in sys.argv[1:]:
        text = open(path, encoding="utf-8").read()
        updated = prune_text(text)
        if updated != text:
            open(path, "w", encoding="utf-8").write(updated)
            print("pruned", path)
    return 0


if __name__ == "__main__":
    sys.exit(main())
