#!/usr/bin/env python3
"""One-shot move of routes/ + services/ into src/modules/<name>/ (PRD §38).

Rewrites every relative import in src/ and test/ so the tree keeps compiling.
Run from apps/api. Deleted after the refactor is verified.
"""
import os
import re
import sys

SRC = "src"

# old path (relative to src) -> new path (relative to src)
MOVES = {
    # ---- controllers (were routes/) ----
    "routes/auth.ts": "modules/auth/controller.ts",
    "routes/adminUsers.ts": "modules/users/controller.ts",
    "routes/profiles.ts": "modules/profiles/controller.ts",
    "routes/stories.ts": "modules/stories/controller.ts",
    "routes/categories.ts": "modules/stories/categoryController.ts",
    "routes/chapters.ts": "modules/chapters/controller.ts",
    "routes/reading.ts": "modules/reading/controller.ts",
    "routes/readingLists.ts": "modules/library/controller.ts",
    "routes/search.ts": "modules/search/controller.ts",
    "routes/recommendations.ts": "modules/recommendations/controller.ts",
    "routes/home.ts": "modules/recommendations/homeController.ts",
    "routes/engagement.ts": "modules/social/controller.ts",
    "routes/posts.ts": "modules/social/postController.ts",
    "routes/chat.ts": "modules/chatrooms/controller.ts",
    "routes/calls.ts": "modules/calling/controller.ts",
    "routes/adminWallet.ts": "modules/wallet/controller.ts",
    "routes/commerce.ts": "modules/payments/controller.ts",
    "routes/storeBilling.ts": "modules/payments/storeBillingController.ts",
    "routes/membership.ts": "modules/subscriptions/controller.ts",
    "routes/authors.ts": "modules/earnings/controller.ts",
    "routes/ads.ts": "modules/ads/controller.ts",
    "routes/support.ts": "modules/meera-ai/controller.ts",
    "routes/notifications.ts": "modules/notifications/controller.ts",
    "routes/moderation.ts": "modules/moderation/controller.ts",
    "routes/analytics.ts": "modules/analytics/controller.ts",
    "routes/adminAnalytics.ts": "modules/analytics/adminController.ts",
    "routes/admin.ts": "modules/admin/controller.ts",
    "routes/adminContent.ts": "modules/admin/contentController.ts",
    "routes/adminFinance.ts": "modules/admin/financeController.ts",
    "routes/adminSupport.ts": "modules/admin/supportController.ts",
    "routes/adminJobs.ts": "modules/admin/jobsController.ts",
    "routes/languages.ts": "modules/settings/controller.ts",
    "routes/uploads.ts": "modules/settings/uploadsController.ts",
    "routes/realtime.ts": "modules/messaging/realtimeController.ts",
    # ---- services ----
    "services/sessions.ts": "modules/auth/sessions.ts",
    "services/oauth.ts": "modules/auth/oauth.ts",
    "services/follows.ts": "modules/profiles/follows.ts",
    "services/stories.ts": "modules/stories/service.ts",
    "services/categories.ts": "modules/stories/categories.ts",
    "services/publishSweep.ts": "modules/stories/publishSweep.ts",
    "services/storyFanout.ts": "modules/stories/storyFanout.ts",
    "services/translate.ts": "modules/stories/translate.ts",
    "services/chapterAccess.ts": "modules/chapters/chapterAccess.ts",
    "services/chapterSweep.ts": "modules/chapters/chapterSweep.ts",
    "services/writerStudio.ts": "modules/writer-studio/service.ts",
    "services/writerBadge.ts": "modules/writer-studio/writerBadge.ts",
    "services/library.ts": "modules/library/service.ts",
    "services/search/index.ts": "modules/search/service.ts",
    "services/search/opensearch.ts": "modules/search/opensearch.ts",
    "services/search/rank.ts": "modules/search/rank.ts",
    "services/search/text.ts": "modules/search/text.ts",
    "services/recommendations.ts": "modules/recommendations/service.ts",
    "services/home.ts": "modules/recommendations/home.ts",
    "services/ranking.ts": "modules/recommendations/ranking.ts",
    "services/coins.ts": "modules/coins/service.ts",
    "services/payments.ts": "modules/payments/service.ts",
    "services/razorpay.ts": "modules/payments/razorpay.ts",
    "services/orderFulfillment.ts": "modules/payments/orderFulfillment.ts",
    "services/storeBilling.ts": "modules/payments/storeBilling.ts",
    "services/membership.ts": "modules/subscriptions/service.ts",
    "services/revenue.ts": "modules/earnings/service.ts",
    "services/tds.ts": "modules/earnings/tds.ts",
    "services/payouts.ts": "modules/payouts/service.ts",
    "services/payoutTransfer.ts": "modules/payouts/payoutTransfer.ts",
    "services/ads.ts": "modules/ads/service.ts",
    "services/support.ts": "modules/meera-ai/service.ts",
    "services/supportCopy.ts": "modules/meera-ai/supportCopy.ts",
    "services/notify.ts": "modules/notifications/service.ts",
    "services/push.ts": "modules/notifications/push.ts",
    "services/mail.ts": "modules/notifications/mail.ts",
    "services/sms.ts": "modules/notifications/sms.ts",
    "services/reports.ts": "modules/reports/service.ts",
    "services/analytics.ts": "modules/analytics/service.ts",
    "services/jobs.ts": "modules/admin/jobs.ts",
    "services/jobHandlers.ts": "modules/admin/jobHandlers.ts",
    "services/languages.ts": "modules/settings/languages.ts",
    "lib/adminUserRow.ts": "modules/users/adminUserRow.ts",
}

SPEC = re.compile(r"""(?P<pre>\bfrom\s*|\bimport\s*\(\s*)(?P<q>['"])(?P<path>\.{1,2}/[^'"]+)(?P=q)""")


def norm(path: str) -> str:
    return os.path.normpath(path).replace(os.sep, "/")


def resolve(importer_old: str, spec: str) -> str:
    target = norm(os.path.join(os.path.dirname(importer_old), spec))
    if target.endswith(".js"):
        target = target[:-3] + ".ts"
    return target


def relpath(from_new: str, to_new: str) -> str:
    rel = os.path.relpath(to_new, os.path.dirname(from_new)).replace(os.sep, "/")
    if not rel.startswith("."):
        rel = "./" + rel
    if rel.endswith(".ts"):
        rel = rel[:-3] + ".js"
    return rel


def main() -> int:
    for old, new in MOVES.items():
        src, dst = os.path.join(SRC, old), os.path.join(SRC, new)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        if os.path.exists(src):
            os.rename(src, dst)
        elif not os.path.exists(dst):
            raise SystemExit(f"missing {src}")

    reverse = {new: old for old, new in MOVES.items()}
    files = []
    for root in ("src", "test", "prisma"):
        for dirpath, _dirs, names in os.walk(root):
            for name in names:
                if name.endswith(".ts"):
                    files.append(norm(os.path.join(dirpath, name)))

    changed = 0
    for path in files:
        old_self = reverse.get(path, path)
        text = open(path, encoding="utf-8").read()

        def swap(match: re.Match, old_self=old_self, path=path) -> str:
            target_old = resolve(old_self, match.group("path"))
            target_new = MOVES.get(target_old, target_old)
            if target_new == target_old:
                return match.group(0)
            spec = relpath(path, target_new)
            return f"{match.group('pre')}{match.group('q')}{spec}{match.group('q')}"

        updated = SPEC.sub(swap, text)
        if updated != text:
            open(path, "w", encoding="utf-8").write(updated)
            changed += 1
    print(f"moved {len(MOVES)} files, rewrote imports in {changed} files")
    return 0


if __name__ == "__main__":
    sys.exit(main())
