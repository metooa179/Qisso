#!/usr/bin/env python3
"""Split a controller file into two modules, moving shared helpers into a service.

Usage: split-controller.py <file> <helpers_end> <split_at> <service> <ctrlA> <ctrlB> <nameA> <nameB>
Line numbers are 1-based; helpers are lines 1..helpers_end-1, controller A body is
helpers_end..split_at-1, controller B body is split_at..end. Imports are pruned per file.
"""
import re
import sys


def prune(header: str, body: str) -> str:
    """Drop imported names the body never mentions."""
    lines = header.splitlines()
    out = []
    for line in lines:
        match = re.match(r"import\s+(type\s+)?\{([^}]*)\}\s+from\s+(['\"][^'\"]+['\"]);", line)
        if not match:
            out.append(line)
            continue
        is_type, names, source = match.groups()
        kept = []
        for name in [n.strip() for n in names.split(",") if n.strip()]:
            ident = name.split(" as ")[-1].strip()
            if re.search(rf"\b{re.escape(ident)}\b", body):
                kept.append(name)
        if kept:
            out.append(f"import {'type ' if is_type else ''}{{ {', '.join(kept)} }} from {source};")
    return "\n".join(out)


def main() -> int:
    path, helpers_end, split_at, service, ctrl_a, ctrl_b, name_a, name_b = sys.argv[1:9]
    helpers_end, split_at = int(helpers_end), int(split_at)
    lines = open(path, encoding="utf-8").read().splitlines(keepends=True)

    head = "".join(lines[: helpers_end - 1])
    body_a = "".join(lines[helpers_end : split_at - 1]).rstrip()
    body_b = "".join(lines[split_at - 1 :]).rstrip()

    def strip_close(body: str) -> str:
        rows = body.splitlines()
        while rows and rows[-1].strip() in ("", "}"):
            rows.pop()
        return "\n".join(rows)

    body_a, body_b = strip_close(body_a), strip_close(body_b)
    # a doc comment for the first route of B sits at the end of A
    rows = body_a.splitlines()
    trailing = []
    while rows and (rows[-1].strip().startswith(("/**", "*", "*/")) or rows[-1].strip().endswith("*/")):
        trailing.insert(0, rows.pop())
    body_a = "\n".join(rows)
    if trailing:
        body_b = "\n".join(trailing) + "\n" + body_b

    # the import block is everything up to the first blank line after the last import
    last_import = max(i for i, line in enumerate(head.splitlines(keepends=True)) if line.startswith("import "))
    import_block = "".join(head.splitlines(keepends=True)[: last_import + 1])

    service_body = head
    for decl in ("const peerSelect", "const memberSelect", "const roomInclude", "const GROUP_MEMBER_LIMIT",
                 "const INVITE_CODE_BYTES", "type RoomRow", "type MessageRow", "function peerOf",
                 "async function hasActiveMembership", "function newInviteCode", "function messageView",
                 "function memberView", "async function roomView", "async function assertCanPost",
                 "const ROOM_CREATOR_ROLES", "async function ownedRoom", "async function groupForModeration",
                 "async function roster", "async function syncMemberCount"):
        service_body = service_body.replace(f"\n{decl}", f"\nexport {decl}")

    open(service, "w", encoding="utf-8").write(service_body.rstrip() + "\n")

    shared = ["peerSelect", "memberSelect", "roomInclude", "RoomRow", "MessageRow", "peerOf",
              "hasActiveMembership", "messageView", "memberView", "roomView", "assertCanPost",
              "ROOM_CREATOR_ROLES", "ownedRoom", "groupForModeration", "roster", "syncMemberCount",
              "GROUP_MEMBER_LIMIT", "INVITE_CODE_BYTES", "newInviteCode"]
    for target, body, name in ((ctrl_a, body_a, name_a), (ctrl_b, body_b, name_b)):
        used = [s for s in shared if re.search(rf"\b{s}\b", body)]
        header = prune(import_block, body)
        if "FastifyInstance" not in header:
            header = "import type { FastifyInstance } from 'fastify';\n" + header
        if used:
            header += f"\nimport {{ {', '.join(used)} }} from './{service.rsplit('/', 1)[-1][:-3]}.js';"
        open(target, "w", encoding="utf-8").write(
            f"{header}\n\nexport async function {name}(app: FastifyInstance): Promise<void> {{\n"
            f"{body.rstrip()}\n}}\n"
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
