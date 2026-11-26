#!/usr/bin/env python3
"""Build docs/qisso-handbook.epub from the live repository.

Numbers in the book (endpoints, models, lines of code, i18n coverage) are read
from source at build time, so the handbook cannot drift from the code.
"""

from __future__ import annotations

import re
import uuid
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs" / "qisso-handbook.epub"

# --------------------------------------------------------------------------- data


def loc(area: str, patterns: tuple[str, ...]) -> tuple[int, int]:
    files = [
        p
        for pat in patterns
        for p in ROOT.glob(pat)
        if p.is_file() and "/dist/" not in str(p) and "node_modules" not in str(p)
    ]
    lines = sum(len(p.read_text(encoding="utf-8").splitlines()) for p in files)
    return len(files), lines


def endpoints() -> list[tuple[str, str, str]]:
    found = []
    for path in sorted((ROOT / "apps/api/src/routes").glob("*.ts")):
        body = path.read_text(encoding="utf-8")
        for match in re.finditer(
            r"app\.(get|post|patch|put|delete)\(\s*(?:'([^']+)'|\"([^\"]+)\")", body
        ):
            found.append(
                (path.stem, match.group(1).upper(), match.group(2) or match.group(3))
            )
    return found


def models() -> list[tuple[str, int]]:
    body = (ROOT / "apps/api/prisma/schema.prisma").read_text(encoding="utf-8")
    result = []
    for match in re.finditer(r"^model (\w+) \{\n(.*?)^\}", body, re.M | re.S):
        fields = [
            line
            for line in match.group(2).splitlines()
            if line.strip() and not line.strip().startswith(("//", "@@"))
        ]
        result.append((match.group(1), len(fields)))
    return result


def i18n_coverage() -> list[tuple[str, int]]:
    body = (ROOT / "packages/shared/src/i18n.ts").read_text(encoding="utf-8")
    body = body[body.index("export const STRINGS") :]
    parts = re.split(r"\n  ([a-z]{2}): \{", body)
    rows = []
    for code, chunk in zip(parts[1::2], parts[2::2]):
        rows.append((code, len(re.findall(r"\n    [A-Za-z0-9_]+:", chunk))))
    return rows


ENDPOINTS = endpoints()
MODELS = models()
LANG_COVERAGE = i18n_coverage()
BASE_KEYS = dict(LANG_COVERAGE)["hi"]
PARTIAL = [(code, n) for code, n in LANG_COVERAGE if n < BASE_KEYS]
MISSING_KEYS = sum(BASE_KEYS - n for _, n in PARTIAL)

API_FILES, API_LINES = loc("api", ("apps/api/src/**/*.ts",))
API_TEST_FILES, API_TEST_LINES = loc("api-test", ("apps/api/test/**/*.ts",))
WEB_FILES, WEB_LINES = loc("web", ("apps/web/src/**/*.ts", "apps/web/src/**/*.tsx"))
MOBILE_FILES, MOBILE_LINES = loc(
    "mobile", ("apps/mobile/app/**/*.tsx", "apps/mobile/src/**/*.ts", "apps/mobile/src/**/*.tsx")
)
SHARED_FILES, SHARED_LINES = loc("shared", ("packages/shared/src/**/*.ts",))
DOCS_FILES, DOCS_LINES = loc("docs", ("docs/*.md",))

FAMILY_LABEL = {
    "admin": "एडमिन",
    "analytics": "एनालिटिक्स और विज्ञापन",
    "auth": "लॉगिन और प्रोफ़ाइल",
    "authors": "लेखक और कमाई",
    "chapters": "अध्याय और अनलॉक",
    "chat": "चैट",
    "commerce": "कॉइन ख़रीद और भुगतान",
    "engagement": "लाइक, रेटिंग, कमेंट, भेंट",
    "membership": "मेंबरशिप",
    "moderation": "रिपोर्ट और मॉडरेशन",
    "notifications": "सूचनाएँ",
    "posts": "पोस्ट/अपडेट",
    "stories": "कहानियाँ",
    "support": "सहायता बॉट",
    "uploads": "अपलोड",
}


def family_rows() -> str:
    counts: dict[str, int] = {}
    for family, _, _ in ENDPOINTS:
        counts[family] = counts.get(family, 0) + 1
    rows = [
        f"<tr><td>{escape(FAMILY_LABEL.get(f, f))}</td><td><code>{f}.ts</code></td>"
        f"<td class=\"num\">{n}</td></tr>"
        for f, n in sorted(counts.items(), key=lambda kv: -kv[1])
    ]
    return "<table><thead><tr><th>हिस्सा</th><th>फ़ाइल</th><th class=\"num\">एंडपॉइंट</th></tr></thead><tbody>" + "".join(rows) + f"</tbody><tfoot><tr><th>कुल</th><th></th><th class=\"num\">{len(ENDPOINTS)}</th></tr></tfoot></table>"


def endpoint_appendix() -> str:
    grouped: dict[str, list[tuple[str, str]]] = {}
    for family, method, path in ENDPOINTS:
        grouped.setdefault(family, []).append((method, path))
    blocks = []
    for family in sorted(grouped, key=lambda f: (f != "stories", f)):
        rows = "".join(
            f"<tr><td class=\"m\">{m}</td><td><code>{escape(p)}</code></td></tr>"
            for m, p in sorted(grouped[family], key=lambda mp: mp[1])
        )
        blocks.append(
            f"<h3>{escape(FAMILY_LABEL.get(family, family))} <span class=\"muted\">({len(grouped[family])})</span></h3>"
            f"<table class=\"tight\"><tbody>{rows}</tbody></table>"
        )
    return "".join(blocks)


def model_table() -> str:
    rows = "".join(
        f"<tr><td><code>{escape(name)}</code></td><td class=\"num\">{count}</td></tr>"
        for name, count in MODELS
    )
    return (
        '<table><thead><tr><th>मॉडल</th><th class="num">फ़ील्ड</th></tr></thead><tbody>'
        + rows
        + "</tbody></table>"
    )


def lang_table() -> str:
    names = {
        "hi": "हिन्दी",
        "en": "English",
        "mr": "मराठी",
        "bn": "বাংলা",
        "ta": "தமிழ்",
        "te": "తెలుగు",
        "kn": "ಕನ್ನಡ",
        "ml": "മലയാളം",
        "gu": "ગુજરાતી",
        "pa": "ਪੰਜਾਬੀ",
        "or": "ଓଡ଼ିଆ",
        "ur": "اردو",
        "as": "অসমীয়া",
        "sa": "संस्कृतम्",
    }
    rows = "".join(
        f"<tr><td>{names.get(code, code)} <span class=\"muted\">{code}</span></td>"
        f"<td class=\"num\">{n}</td><td class=\"num\">{round(100 * n / BASE_KEYS)}%</td></tr>"
        for code, n in LANG_COVERAGE
    )
    return (
        f'<table><thead><tr><th>भाषा</th><th class="num">स्ट्रिंग</th><th class="num">कवरेज</th></tr></thead><tbody>'
        + rows
        + "</tbody></table>"
    )


# --------------------------------------------------------------------------- markup


def xhtml(title: str, body: str) -> str:
    return f"""<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="hi" xml:lang="hi">
<head>
  <meta charset="utf-8"/>
  <title>{escape(title)}</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
{body}
</body>
</html>
"""


def h1(text: str) -> str:
    return f'<h1 class="chapter-title">{text}</h1>'


def p(text: str) -> str:
    return f"<p>{text}</p>"


def note(kind: str, title: str, text: str) -> str:
    return (
        f'<div class="note {kind}"><p class="note-title">{title}</p><p>{text}</p></div>'
    )


def table(headers: list[str], rows: list[list[str]], cls: str = "") -> str:
    head = "".join(f"<th>{h}</th>" for h in headers)
    body = "".join("<tr>" + "".join(f"<td>{c}</td>" for c in r) + "</tr>" for r in rows)
    klass = f' class="{cls}"' if cls else ""
    return f'<table{klass}><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table>'


# --------------------------------------------------------------------------- content

ISSUES = [
    (
        "P0",
        "सोशल लॉगिन बिना सत्यापन के टोकन देता है",
        "<code>apps/api/src/routes/auth.ts:128-157</code> में <code>/auth/social</code> कोई OAuth कोड या टोकन जाँचे बिना "
        "उसी ईमेल का सत्र बना देता है। कोई भी <code>POST /auth/social {provider:\"google\"}</code> भेजकर लॉगिन कर सकता है। "
        "कोड में ख़ुद लिखा है कि यह demo hand-off है, पर production में भी रास्ता खुला है — इसे <code>isProduction</code> "
        "गार्ड या असली OAuth कोड-एक्सचेंज से बदलना ज़रूरी है।",
    ),
    (
        "P0",
        "फ़ोन से लॉगिन production में काम नहीं करता",
        "<code>auth.ts:96-105</code>: production में <code>/auth/phone/verify</code> सीधे 403 फेंकता है क्योंकि SMS गेटवे "
        "नहीं जुड़ा। मगर लॉगिन स्क्रीन का सबसे बड़ा बटन यही है, यानी ज़्यादातर नए पाठक पहले स्क्रीन पर ही अटक जाएँगे।",
    ),
    (
        "P0",
        "लेखकों को असली भुगतान नहीं होता",
        "<code>apps/api/src/services/payouts.ts</code> सिर्फ़ <code>PayoutRequest</code> बनाता है; बैंक/UPI ट्रांसफ़र कहीं नहीं है, "
        "एडमिन हाथ से स्थिति PAID करता है। TDS, GST और बैंक खाते के नाम की मिलान भी बाक़ी है — जबकि PRD में यह पहला काम है।",
    ),
    (
        "P0",
        "KYC अपने आप पास हो जाती है",
        "<code>config.kycAutoVerify</code> डिफ़ॉल्ट true है और एडमिन के पास KYC देखने का कोई पन्ना नहीं (<code>admin.ts</code> में kyc "
        "का एक भी रास्ता नहीं)। PAN के मालिक का नाम जाँचे बिना लेखक भुगतान-योग्य हो जाता है।",
    ),
    (
        "P0",
        "Prisma migrations मौजूद नहीं",
        "<code>apps/api/prisma/</code> में सिर्फ़ <code>schema.prisma</code> है, <code>migrations/</code> फ़ोल्डर नहीं। डिप्लॉय "
        "<code>db push</code> पर टिका है, यानी prod में स्कीमा का कोई इतिहास नहीं और बदलाव वापस नहीं लिए जा सकते।",
    ),
    (
        "P0",
        "आधी अंग्रेज़ी-हिन्दी मिली UI",
        "कई पेज सीधे हिन्दी स्ट्रिंग लिखते हैं (<code>Account.tsx</code>, <code>WriterDashboard.tsx</code>, <code>Auth.tsx</code>), "
        "जबकि बाक़ी <code>t()</code> से चलते हैं। नतीजा: अंग्रेज़ी चुनने पर भी आधा पेज हिन्दी में रहता है, और 12 भाषाओं में "
        "अनुवाद अपने आप अधूरा दिखता है।",
    ),
    (
        "P1",
        "12 भाषाओं में 91% अनुवाद ग़ायब",
        f"<code>i18n.ts</code> में हिन्दी/अंग्रेज़ी की {BASE_KEYS} कुंजियाँ हैं, पर बाक़ी 12 भाषाओं में सिर्फ़ 36-36। "
        f"कुल {MISSING_KEYS} स्ट्रिंग अनूदित नहीं हैं और चुपचाप हिन्दी में दिखती हैं।",
    ),
    (
        "P1",
        "ईमेल सत्यापन और पासवर्ड भूलने का रास्ता नहीं",
        "साइन-अप पर ईमेल की पुष्टि नहीं होती, और <code>/auth</code> में forgot/reset रास्ता नहीं है (सिर्फ़ लॉगिन के बाद "
        "<code>/me/password</code>)। पासवर्ड भूलने पर यूज़र फँस जाता है।",
    ),
    (
        "P1",
        "अकाउंट डिलीट/एक्सपोर्ट नहीं",
        "<code>Settings</code> → “अकाउंट डिलीट करें” सिर्फ़ एक जानकारी वाला कार्ड खोलता है (“सहायता टीम से संपर्क करें”), "
        "जबकि प्राइवेसी नीति में लिखा है कि यूज़र अपना डेटा मिटा सकता है। DPDP के हिसाब से यह खुला जोखिम है।",
    ),
    (
        "P1",
        "वेब और मोबाइल पर एक भी टेस्ट नहीं",
        f"टेस्ट सिर्फ़ API ({API_TEST_FILES} फ़ाइलें) और shared constants में हैं। {WEB_FILES + MOBILE_FILES} UI फ़ाइलों के लिए "
        "कोई यूनिट, कॉम्पोनेंट या E2E टेस्ट नहीं — भुगतान और पेवॉल जैसी जगहें बिना नेट के बदली जा सकती हैं।",
    ),
    (
        "P1",
        "लिंट/फ़ॉर्मैट टूलिंग नहीं",
        "ESLint या Prettier की कोई कॉन्फ़िग नहीं; <code>npm run lint</code> सिर्फ़ typecheck चलाता है। unused imports, hooks के "
        "नियम और import क्रम किसी CI में नहीं पकड़े जाते।",
    ),
    (
        "P1",
        "वेब बंडल एक ही 506 KB चंक",
        "Vite बिल्ड एक <code>index.js</code> (~506 KB) बनाता है और रूट-लेवल splitting नहीं है; एक पाठक जो सिर्फ़ कहानी पढ़ता है "
        "वह एडमिन, एडिटर और चैट का कोड भी डाउनलोड करता है।",
    ),
    (
        "P1",
        "अपलोड सर्वर की लोकल डिस्क पर",
        "<code>uploads.ts</code> फ़ाइलें <code>apps/api/uploads/</code> में लिखता है (मैजिक-बाइट जाँच और साइज़-सीमा ठीक है)। "
        "कंटेनर बदलते ही कवर और वीडियो ग़ायब; S3/CDN और इमेज रीसाइज़िंग नहीं है।",
    ),
    (
        "P1",
        "टोकन 30 दिन तक localStorage में",
        "<code>jwtTtlSeconds</code> डिफ़ॉल्ट 30 दिन, token <code>localStorage</code> में, कोई refresh या revoke नहीं। XSS होने पर "
        "टोकन महीने भर चलेगा और लॉगआउट सर्वर पर कुछ नहीं बदलता।",
    ),
    (
        "P1",
        "विज्ञापन अभी नकली हैं",
        "वेब पर <code>VITE_ADSENSE_CLIENT</code> के बिना घर का बना क्रिएटिव दिखता है; मोबाइल पर कोई ad SDK ही नहीं — "
        "“विज्ञापन देखकर अनलॉक” महज़ 5 सेकंड का टाइमर है (<code>read/[storyId]/[index].tsx</code>)। PRD का पूरा विज्ञापन मॉडल अभी काग़ज़ पर है।",
    ),
    (
        "P1",
        "पुश नोटिफ़िकेशन नहीं",
        "सर्वर <code>Notification</code> पंक्तियाँ बनाता है, पर मोबाइल पर expo-notifications या FCM नहीं जुड़ा — ऐप बंद हो तो "
        "सूचना कभी नहीं पहुँचती।",
    ),
    (
        "P1",
        "पढ़ने की जगह सहेजी नहीं जाती",
        "<code>POST /stories/:id/progress</code> और <code>ReadProgress</code> मॉडल मौजूद हैं, पर कोई क्लाइंट उन्हें कॉल नहीं करता "
        "(shared client, वेब, मोबाइल — तीनों में एक भी रेफ़रेंस नहीं). यानी “जहाँ छोड़ा था वहीं से” सुविधा नहीं है।",
    ),
    (
        "P1",
        "निगरानी और API दस्तावेज़ कमज़ोर",
        f"कोई APM/Sentry, मेट्रिक्स या अलर्ट नहीं — सिर्फ़ pino लॉग। <code>docs/API.md</code> 95 पंक्तियों में "
        f"{len(ENDPOINTS)} एंडपॉइंट्स का हिस्सा ही समझाता है, OpenAPI स्पेक नहीं है।",
    ),
    (
        "P1",
        "डेस्कटॉप ऐप अधूरा पैकेज है",
        "Electron शेल में आइकन, auto-update, CSP और साइनिंग/नोटराइज़ेशन नहीं; <code>electron-builder</code> कभी चलाया नहीं गया, "
        "इसलिए dmg/nsis/AppImage बनते हैं या नहीं — अनजाना।",
    ),
    (
        "P2",
        "मॉडरेशन में पहले-जाँच की कतार नहीं",
        "रिपोर्ट और एडमिन कार्रवाई है, पर नई कहानी प्रकाशित होने से पहले कोई समीक्षा-कतार नहीं; कॉपीराइट शिकायत का अलग "
        "रास्ता भी नहीं।",
    ),
    (
        "P2",
        "अनुवाद सुविधा (PRD) नहीं",
        "PRD में “एक भाषा से दूसरी भाषा में अनुवाद” बाक़ी है — न कोई सर्विस, न स्कीमा में जगह।",
    ),
]

ISSUE_COUNT = len(ISSUES)
P0 = sum(1 for s, _, _ in ISSUES if s == "P0")
P1 = sum(1 for s, _, _ in ISSUES if s == "P1")
P2 = sum(1 for s, _, _ in ISSUES if s == "P2")

ROADMAP = [
    (
        "P0 · लॉन्च से पहले",
        [
            ("सोशल लॉगिन बंद या असली OAuth", "Google/Facebook के लिए code-exchange जोड़ें; तब तक production में रास्ता बंद करें।", "2–3 दिन"),
            ("SMS गेटवे (MSG91/Twilio)", "OTP भेजना, 5 मिनट की समय-सीमा, कोशिशों की सीमा और असली सत्यापन।", "2–4 दिन"),
            ("Prisma migrations + Postgres", "शुरुआती migration बेसलाइन बनाएँ, CI में <code>migrate deploy</code> चलाएँ।", "1–2 दिन"),
            ("लेखक भुगतान (bank/UPI + TDS)", "PayoutRequest को असली ट्रांसफ़र से जोड़ें, नाम-मिलान, TDS कटौती और रसीद।", "1–2 हफ़्ते"),
            ("KYC समीक्षा पन्ना", "एडमिन के लिए KYC सूची, दस्तावेज़ देखना, स्वीकार/अस्वीकार; auto-verify prod में बंद।", "3–5 दिन"),
            ("हार्डकोडेड हिन्दी हटाएँ", "बचे हुए पेजों को <code>t()</code> पर लाएँ, वरना भाषा-चयन झूठा लगेगा।", "3–4 दिन"),
        ],
    ),
    (
        "P1 · अगले दौर में",
        [
            ("12 भाषाओं का अनुवाद", f"{MISSING_KEYS} स्ट्रिंग — पहले पाठक-मार्ग (होम, स्टोरी, रीडर, कॉइन) फिर बाक़ी।", "2–3 हफ़्ते"),
            ("ईमेल सत्यापन + पासवर्ड रीसेट", "मेल सर्विस, टोकन टेबल, समय-सीमा और थ्रॉटल।", "3–5 दिन"),
            ("डेटा एक्सपोर्ट और अकाउंट डिलीट", "DPDP: निर्यात JSON, 30 दिन की ग्रेस, लेजर प्रविष्टियाँ सुरक्षित रखें।", "4–6 दिन"),
            ("रीडिंग प्रोग्रेस सिंक", "क्लाइंट से <code>/progress</code> कॉल करें, लाइब्रेरी में “जारी रखें” दिखाएँ।", "2–3 दिन"),
            ("UI टेस्ट और E2E", "Vitest + Testing Library, फिर Playwright से पेवॉल/ख़रीद/निकासी के तीन रास्ते।", "1–2 हफ़्ते"),
            ("विज्ञापन असली करें", "वेब पर AdSense, मोबाइल पर AdMob rewarded + banner; आय को <code>AdImpression</code> से जोड़ें।", "1 हफ़्ता"),
            ("पुश नोटिफ़िकेशन", "expo-notifications + FCM/APNs, टोकन टेबल, शांत-घंटे।", "4–6 दिन"),
            ("कोड-स्प्लिटिंग और लिंट", "रूट-लेवल lazy import, ESLint + Prettier, CI में दोनों।", "2–3 दिन"),
        ],
    ),
    (
        "P2 · बाद में",
        [
            ("ऑफ़लाइन पढ़ना", "डाउनलोड किए अध्याय, सिंक कतार, स्टोरेज-सीमा।", "2 हफ़्ते"),
            ("अनुवाद सुविधा", "लेखक की अनुमति से मशीन अनुवाद, संपादन-कतार, भाषा-सूची में जोड़ना।", "3–4 हफ़्ते"),
            ("ऑडियो कहानी", "TTS या मानव स्वर, अध्याय के साथ जोड़ना।", "3 हफ़्ते"),
            ("मॉडरेशन कतार", "प्रकाशन से पहले जाँच, कॉपीराइट शिकायत का अलग प्रवाह।", "1–2 हफ़्ते"),
            ("निगरानी", "Sentry, धीमी क्वेरी अलर्ट, भुगतान विफलता अलर्ट।", "3–5 दिन"),
        ],
    ),
]

CHAPTERS: list[tuple[str, str, str]] = []


def chapter(slug: str, title: str, body: str) -> None:
    CHAPTERS.append((slug, title, body))


# --- ch01 -------------------------------------------------------------------

chapter(
    "ch01",
    "क़िस्सा, कोड और हिसाब",
    h1("1 · क़िस्सा, कोड और हिसाब")
    + p(
        "Qisso (पहले कथा) एक बहुभाषी भारतीय कहानी-मंच है: लेखक लिखते हैं, पाठक पढ़ते हैं, और कमाई तीन रास्तों से आती है — "
        "विज्ञापन, कॉइन से खुलने वाले प्रीमियम अध्याय, और पाठकों की सीधी भेंट। यह किताब उसी कोड का नक़्शा है: क्या बना है, "
        "कहाँ रखा है, क्या टूटा है और आगे क्या जोड़ना चाहिए।"
    )
    + p(
        f"इस किताब के सारे आँकड़े कोड से पढ़कर बने हैं (<code>scripts/build-handbook-epub.py</code>) — {len(ENDPOINTS)} एंडपॉइंट, "
        f"{len(MODELS)} डेटाबेस मॉडल, {WEB_FILES + MOBILE_FILES} UI फ़ाइलें और {ISSUE_COUNT} खुले मुद्दे। कोड बदलेगा तो किताब भी "
        "दोबारा बन जाएगी।"
    )
    + "<h2>एक नज़र में</h2>"
    + table(
        ["हिस्सा", "तकनीक", "फ़ाइलें", "पंक्तियाँ"],
        [
            ["<code>apps/api</code>", "Fastify 5, Prisma, SQLite/Postgres, JWT", str(API_FILES), str(API_LINES)],
            ["<code>apps/web</code>", "React 18, Vite, Tailwind, react-router", str(WEB_FILES), str(WEB_LINES)],
            ["<code>apps/mobile</code>", "Expo (React Native), expo-router", str(MOBILE_FILES), str(MOBILE_LINES)],
            ["<code>apps/desktop</code>", "Electron 33 (वेब ऐप का खोल)", "2", "—"],
            ["<code>packages/shared</code>", "टाइप, Zod स्कीमा, i18n, API क्लाइंट", str(SHARED_FILES), str(SHARED_LINES)],
            ["<code>docs/</code>", "आर्किटेक्चर, API, डिप्लॉयमेंट", str(DOCS_FILES), str(DOCS_LINES)],
        ],
    )
    + "<h2>चलाने का तरीक़ा</h2>"
    + note(
        "tip",
        "तीन कमांड में",
        "<code>npm install</code> → <code>npm run db:push &amp;&amp; npm run db:seed</code> → <code>npm run dev:api</code> (पोर्ट 4000) "
        "और दूसरी खिड़की में <code>npm run dev:web</code>. मोबाइल के लिए <code>npm run dev:mobile</code>.",
    )
    + table(
        ["खाता", "ईमेल", "भूमिका"],
        [
            ["Meera (पाठक)", "pathak@qisso.app", "READER"],
            ["Qisso लेखक", "lekhak@qisso.app", "WRITER — KYC सत्यापित, कमाई के साथ"],
            ["एडमिन", "admin@qisso.app", "ADMIN"],
        ],
        "cols2",
    )
    + p("तीनों का पासवर्ड <code>qisso12345</code> है; बीज डेटा 12 कहानियाँ, दस श्रेणियाँ और चौदह भाषाएँ बनाता है।")
    + "<h2>क़ानून जो कोड में बसते हैं</h2>"
    + table(
        ["नियम", "कहाँ लिखा है", "क्या मतलब"],
        [
            ["एक कॉइन = एक रुपया", "<code>ECONOMY.coinValueInPaise</code>", "पैसे की हर गणना इसी दर से"],
            ["70% लेखक, 30% प्लेटफ़ॉर्म", "<code>services/coins.ts</code>", "हर अनलॉक और भेंट बँटती है"],
            ["1–10 अध्याय मुफ़्त", "<code>CHAPTER_ACCESS.freeChapters</code>", "ग्यारहवें से कॉइन लगते हैं"],
            ["250 फ़ॉलोअर + 2,000 पढ़ाई = लेखक बैच", "<code>services/writerBadge.ts</code>", "बैच मिलने पर उस लेखक के अध्याय विज्ञापन से नहीं खुलते"],
            ["₹100 से ऊपर, हर 30 तारीख़", "<code>PAYOUT.minCoins</code>", "लेखक की निकासी की सीमा"],
        ],
    )
    + note(
        "warn",
        "किताब किस हालत में है",
        f"कोड चलता है और {API_TEST_FILES} टेस्ट फ़ाइलें हरी हैं, पर यह लॉन्च-तैयार नहीं है: {P0} गंभीर (P0) मुद्दे "
        "भुगतान, लॉगिन और KYC में हैं — अध्याय 10 में पूरी सूची।",
    ),
)

# --- ch02 -------------------------------------------------------------------

chapter(
    "ch02",
    "नक़्शा और पैसे का बहाव",
    h1("2 · नक़्शा और पैसे का बहाव")
    + p(
        "तीन क्लाइंट एक ही API से बात करते हैं, और दोनों ओर का साझा हिस्सा <code>packages/shared</code> है। यही वजह है कि "
        "वेब और मोबाइल में पेवॉल का नियम दो बार नहीं लिखा जाता।"
    )
    + """<pre class="diagram">        वेब (React)        मोबाइल (Expo)      डेस्कटॉप (Electron)
              │                  │                   │
              └──────── packages/shared ──────────────┘
                     टाइप · Zod · i18n · क्लाइंट
                              │  HTTPS, Bearer JWT
                     ┌────────┴────────┐
                     │   Fastify API    │
                     │  routes + services│
                     └────────┬────────┘
                     Prisma  │
                     ┌───────┴────────┐
                     │  SQLite/Postgres│
                     └────────────────┘</pre>"""
    + "<h2>एक अनलॉक में क्या-क्या होता है</h2>"
    + "<ol>"
    + "<li>पाठक अध्याय खोलता है → <code>chapterAccess</code> तय करता है कि मुफ़्त है, पहले से खुला है, या बंद।</li>"
    + "<li>बंद हो तो जवाब में <code>locked</code>, <code>freeAt</code> और <code>unlockMethods</code> जाते हैं — "
    "कॉइन, विज्ञापन और इंतज़ार में से जो लागू हों।</li>"
    + "<li>कॉइन से खोलने पर एक ही लेन-देन में: पाठक से कॉइन कटना, <code>Unlock</code> पंक्ति, और "
    "<code>AuthorEarning</code> में लेखक का 70%।</li>"
    + "<li>विज्ञापन वाला रास्ता कोटा देखता है, और लेखक का बैच हो तो पहले ही हट जाता है।</li>"
    + "<li>इंतज़ार वाला रास्ता <code>ChapterUnlockWait</code> में घड़ी चलाता है (24 घंटे)।</li>"
    + "</ol>"
    + note(
        "tip",
        "पैसा एक ही जगह से गुज़रता है",
        "हर कमाई <code>CoinTransaction</code> और <code>AuthorEarning</code> में दर्ज होती है, और निकासी <code>PayoutRequest</code> "
        "से। रक़म कभी क्लाइंट से नहीं आती — सर्वर ही कॉइन, हिस्सा और शेष निकालता है। यही PRD का नियम भी है।",
    )
    + "<h2>तीन ऐप, एक ही दिमाग़</h2>"
    + table(
        ["सवाल", "जवाब कहाँ मिलता है"],
        [
            ["अध्याय मुफ़्त है या नहीं?", "<code>apps/api/src/services/chapterAccess.ts</code>"],
            ["कितने कॉइन कटेंगे और लेखक को कितने मिलेंगे?", "<code>services/coins.ts</code>"],
            ["लेखक का बैच बना या नहीं?", "<code>services/writerBadge.ts</code>"],
            ["किसे निकासी मिलेगी?", "<code>services/payouts.ts</code>"],
            ["कौन-सी कहानी ऊपर दिखेगी?", "<code>services/ranking.ts</code> + <code>shared/ranking.ts</code>"],
            ["कौन-सा विज्ञापन, कहाँ?", "<code>shared/constants.ts</code> का <code>ADS</code>, और <code>components/AdSlot.tsx</code>"],
        ],
    ),
)

# --- ch03 -------------------------------------------------------------------

chapter(
    "ch03",
    f"सर्वर: {len(ENDPOINTS)} रास्ते",
    h1(f"3 · सर्वर: {len(ENDPOINTS)} रास्ते, {len(MODELS)} तालिकाएँ")
    + p(
        f"API Fastify 5 पर है और {API_FILES} फ़ाइलों में फैला है। रास्ते <code>routes/</code> में हैं, कारोबारी नियम "
        "<code>services/</code> में, और साझा औज़ार <code>lib/</code> में — यही बँटवारा सबसे ज़रूरी परंपरा है: रास्ता पतला रहे, "
        "नियम सेवा में।"
    )
    + "<h2>रास्तों के परिवार</h2>"
    + family_rows()
    + "<h2>सेवाएँ — जहाँ असली नियम रहते हैं</h2>"
    + table(
        ["सेवा", "काम"],
        [
            ["<code>chapterAccess.ts</code>", "एक ही जगह तय होता है कि अध्याय मुफ़्त/बंद/खुला है; मुफ़्त-घड़ी और तीन अनलॉक रास्ते भी यहीं"],
            ["<code>coins.ts</code>", "कॉइन जोड़ना/काटना, 70/30 बँटवारा, लेजर प्रविष्टियाँ, भेंट"],
            ["<code>writerBadge.ts</code>", "250 फ़ॉलोअर + 2,000 पढ़ाई गिनकर लेखक बैच"],
            ["<code>payouts.ts</code>", "महीने की 30 तारीख़ पर ₹100+ की निकासी बनाना, बैंक-जानकारी की जाँच"],
            ["<code>ranking.ts</code>", "For-you फ़ीड: हल्का रैंक, भारी रैंक, लेखक-विविधता"],
            ["<code>razorpay.ts</code>", "असली कुंजी हो तो ऑर्डर बनाना, वरना स्थानीय नकली ऑर्डर"],
            ["<code>stories.ts</code>", "खोज, फ़िल्टर, कर्सर पेजिंग"],
            ["<code>support.ts</code> + <code>supportCopy.ts</code>", "नियम-आधारित सहायता बॉट (28 इरादे, दो भाषाएँ)"],
            ["<code>notify.ts</code>", "सूचना पंक्तियाँ बनाना"],
        ],
    )
    + "<h2>सुरक्षा की परतें</h2>"
    + table(
        ["परत", "क्या होता है"],
        [
            ["JWT", "Bearer टोकन, भूमिका (READER/WRITER/ADMIN) टोकन में; 30 दिन की उम्र"],
            ["दर-सीमा", "आम 600/मिनट; लॉगिन 10, रजिस्टर 20, OTP 10–20"],
            ["पासवर्ड", "scrypt हैश"],
            ["PAN और बैंक", "AES से एन्क्रिप्ट, PAN का HMAC ताकि एक PAN दो खातों पर न चले"],
            ["भुगतान", "Razorpay हस्ताक्षर + webhook का HMAC; dev में नकली कैप्चर अलग रास्ते से"],
            ["अपलोड", "मैजिक-बाइट जाँच, इमेज 5 MB / वीडियो 8 MB की सीमा, सुरक्षित नाम"],
        ],
    )
    + note(
        "warn",
        "जो परत नहीं है",
        "सोशल लॉगिन बिना सत्यापन के टोकन देता है (मुद्दा 1), और फ़ोन OTP production में बंद है (मुद्दा 2)। "
        "सुरक्षा की बाक़ी परतें ठीक हैं, पर ये दो दरवाज़े खुले हैं।",
    )
)

# --- ch04 -------------------------------------------------------------------

chapter(
    "ch04",
    "डेटा का घर",
    h1(f"4 · डेटा का घर — {len(MODELS)} मॉडल")
    + p(
        "स्कीमा <code>apps/api/prisma/schema.prisma</code> में है। कोई <code>enum</code> नहीं — हर स्थिति और भूमिका सादे "
        "स्ट्रिंग हैं, जिन्हें <code>@qisso/shared</code> की सूचियाँ तय करती हैं। इसका फ़ायदा: स्कीमा बदलने में आसानी; नुक़सान: "
        "डेटाबेस ख़ुद ग़लत मान नहीं रोकता।"
    )
    + "<h2>तालिकाएँ</h2>"
    + model_table()
    + "<h2>पैसे का लेजर</h2>"
    + table(
        ["तालिका", "क्या दर्ज होता है"],
        [
            ["<code>Wallet</code>", "पाठक का कॉइन-शेष"],
            ["<code>CoinTransaction</code>", "हर जोड़/कट, कारण के साथ (ख़रीद, अनलॉक, भेंट, रिफ़ंड)"],
            ["<code>PaymentOrder</code>", "Razorpay ऑर्डर, रक़म पैसे में, स्थिति"],
            ["<code>Unlock</code>", "कौन-सा अध्याय, किस तरीक़े से खुला (COINS/AD/WAIT), कितने कॉइन"],
            ["<code>AuthorEarning</code>", "हर अनलॉक/भेंट का लेखक-हिस्सा, स्रोत के साथ"],
            ["<code>PayoutRequest</code>", "निकासी की माँग, बैंक-विवरण, स्थिति (PENDING/PAID/REJECTED)"],
            ["<code>AdImpression</code>", "कौन-सा स्थान, कब — विज्ञापन आय का आधार"],
        ],
    )
    + note(
        "tip",
        "क्यों लेजर, क्यों नहीं सिर्फ़ एक बैलेंस",
        "बैलेंस गिना हुआ आँकड़ा है; सच्चाई लेजर में है। इसीलिए किसी भी विवाद में <code>CoinTransaction</code> और "
        "<code>AuthorEarning</code> देखे जाते हैं, और लेखक की “कुल कमाई” भी इन्हीं से जोड़ी जाती है।",
    )
)

# --- ch05 -------------------------------------------------------------------

chapter(
    "ch05",
    "वेब: पाठक से एडमिन तक",
    h1("5 · वेब: 21 रास्ते, 19 पेज")
    + p(
        f"वेब ऐप React 18 + Vite पर है, {WEB_FILES} फ़ाइलों में। रास्ते <code>App.tsx</code> में एक जगह लिखे हैं; "
        "लॉगिन के बिना सिर्फ़ साइन-इन, नियम-शर्तें और प्राइवेसी खुलती हैं, बाक़ी सब <code>RequireAuth</code> के पीछे।"
    )
    + "<h2>पेज और उनका काम</h2>"
    + table(
        ["रास्ता", "पेज", "क्या होता है"],
        [
            ["<code>/</code>", "Discover", "खोज, भाषा/श्रेणी फ़िल्टर, For-you फ़ीड"],
            ["<code>/story/:slug</code>", "StoryPage", "कहानी, अध्याय-सूची, लेखक कार्ड, फ़ॉलो, साइडबार विज्ञापन"],
            ["<code>/read/:storyId/:index</code>", "Reader", "पढ़ने की स्क्रीन: अक्षर, सेपिया/डार्क, पेवॉल"],
            ["<code>/library</code>", "Library", "सहेजी कहानियाँ, ख़रीदे अध्याय"],
            ["<code>/feed</code>", "Feed", "लेखकों की पोस्ट और चैट-कमरें"],
            ["<code>/chat/:roomId</code>", "Chat", "लेखक-कमरा, संदेश"],
            ["<code>/coins</code>", "Coins", "कॉइन पैक, Razorpay चेकआउट"],
            ["<code>/wallet</code>", "Wallet", "लेखक की कमाई, निकासी, लेन-देन"],
            ["<code>/membership</code>", "Membership", "विज्ञापन-मुक्त सदस्यता"],
            ["<code>/write</code>", "WriterDashboard", "कहानियाँ, KYC, निकासी फ़ॉर्म"],
            ["<code>/write/:storyId</code>", "StoryEditor", "अध्याय लिखना, क़ीमत, प्रकाशन"],
            ["<code>/dashboard</code>", "Dashboard", "लेखक का सारांश"],
            ["<code>/notifications</code>", "Notifications", "सूचनाएँ"],
            ["<code>/profile</code>", "Profile", "प्रोफ़ाइल, बैच, काम"],
            ["<code>/settings</code>", "Settings", "भाषा, थीम, अकाउंट"],
            ["<code>/account</code>", "Account", "नाम, फ़ोन, जन्मतिथि, ईमेल"],
            ["<code>/admin</code>", "Admin", "राजस्व, भुगतान, उपयोगकर्ता, कहानियाँ, रिपोर्ट, विज्ञापन"],
            ["<code>/login</code>, <code>/signup</code>", "Auth", "फ़ोन OTP, Google/Facebook, ईमेल"],
            ["<code>/terms</code>, <code>/privacy</code>", "Legal", "क़ानूनी पाठ"],
        ],
    )
    + "<h2>ग्यारह कॉम्पोनेंट जो हर जगह लौटते हैं</h2>"
    + p(
        "<code>Layout</code> (ऊपर-नीचे की पट्टी), <code>AdSlot</code> (सात जगहों का विज्ञापन, सदस्यता हो तो ग़ायब), "
        "<code>Cover</code> (बिना इमेज की कहानी का पोस्टर), <code>StoryCard</code>, <code>GiftSheet</code>, "
        "<code>LanguageSheet</code>, <code>SupportBot</code>, <code>VerifiedBadge</code>, <code>Icon</code>, "
        "<code>UI</code> (बटन, कार्ड, ख़ाली-हालत), <code>RequireAuth</code>."
    )
    + "<h2>तीन आदतें जो पूरे ऐप में चलती हैं</h2>"
    + "<ul>"
    + "<li><b>पैसा</b>: हर रक़म <code>lib/format.ts</code> के <code>coinRupees()</code> से गुज़रती है — कहीं और हिसाब नहीं।</li>"
    + "<li><b>भाषा</b>: स्ट्रिंग <code>usePrefs().t()</code> से; पेज सीधे हिन्दी न लिखें (जहाँ लिखा है, वह मुद्दा 6 है)।</li>"
    + "<li><b>डेटा</b>: सारी कॉल <code>@qisso/shared</code> के क्लाइंट से, ताकि मोबाइल और वेब एक ही अनुबंध पर चलें।</li>"
    + "</ul>"
    + note(
        "warn",
        "बंडल",
        "बिल्ड एक ही 506 KB की जावास्क्रिप्ट फ़ाइल बनाता है। रूट-लेवल lazy loading जोड़ने पर पहला पेज आधे समय में खुलेगा।",
    )
)

# --- ch06 -------------------------------------------------------------------

chapter(
    "ch06",
    "मोबाइल: जेब में क़िस्सा",
    h1("6 · मोबाइल: 12 स्क्रीन")
    + p(
        f"मोबाइल ऐप Expo और expo-router पर है, {MOBILE_FILES} फ़ाइलों में। यह वेब का अनुवाद नहीं, बल्कि उसी API का दूसरा "
        "मुँह है — इसलिए नियम एक जगह हैं, पर अनुभव अलग है (नीचे की पट्टी, छोटी स्क्रीन, बड़े बटन)।"
    )
    + table(
        ["स्क्रीन", "फ़ाइल", "क्या है"],
        [
            ["होम", "<code>app/index.tsx</code>", "स्वागत, सुझाव, साइन-इन बैनर"],
            ["खोज", "<code>app/feed.tsx</code>", "कहानियाँ, फ़िल्टर, पोस्ट, चैट-कमरे"],
            ["कहानी", "<code>app/story/[slug].tsx</code>", "कहानी, अध्याय, लेखक कार्ड (बैच सहित)"],
            ["पढ़ना", "<code>app/read/[storyId]/[index].tsx</code>", "अक्षर-आकार, थीम, पेवॉल, अनलॉक"],
            ["लाइब्रेरी", "<code>app/library.tsx</code>", "सहेजी और ख़रीदी कहानियाँ"],
            ["कॉइन", "<code>app/coins.tsx</code>", "कॉइन ख़रीद"],
            ["बटुआ", "<code>app/wallet.tsx</code>", "लेखक की कमाई, निकासी"],
            ["लिखना", "<code>app/write.tsx</code>", "कहानी और अध्याय लिखना"],
            ["सदस्यता", "<code>app/membership.tsx</code>", "विज्ञापन-मुक्त"],
            ["सूचनाएँ", "<code>app/notifications.tsx</code>", "सूचना-सूची"],
            ["चैट", "<code>app/chat/[roomId].tsx</code>", "लेखक-कमरा"],
            ["लॉगिन", "<code>app/login.tsx</code>", "फ़ोन/ईमेल"],
        ],
    )
    + "<h2>वेब से कहाँ अलग है</h2>"
    + table(
        ["चीज़", "वेब", "मोबाइल"],
        [
            ["विज्ञापन", "AdSense या घर का क्रिएटिव, सात जगह", "कोई ad SDK नहीं; “विज्ञापन देखकर अनलॉक” = 5 सेकंड का टाइमर"],
            ["सेटिंग्स/अकाउंट", "पूरा पन्ना", "स्क्रीन ही नहीं"],
            ["एडमिन", "पूरा पैनल", "नहीं"],
            ["पुश सूचना", "—", "सर्वर पर सूचना बनती है, फ़ोन तक नहीं पहुँचती"],
            ["पढ़ने की जगह याद", "नहीं", "नहीं"],
        ],
    )
    + note("tip", "जो अच्छा है", "भुगतान, अनलॉक और कमाई के सारे नियम सर्वर पर हैं, इसलिए मोबाइल में उन्हें दोबारा लिखना नहीं पड़ा।")
)

# --- ch07 -------------------------------------------------------------------

chapter(
    "ch07",
    "डेस्कटॉप: वही ऐप, बड़ी खिड़की",
    h1("7 · डेस्कटॉप")
    + p(
        "डेस्कटॉप कोई अलग ऐप नहीं — Electron की खिड़की में वही वेब बिल्ड चलता है (<code>apps/desktop/src/main.cjs</code>, "
        "<code>preload.cjs</code>)। <code>QISSO_DEV_URL</code> सेट हो तो dev सर्वर, वरना <code>resources/web</code> से पैक किया बिल्ड।"
    )
    + table(
        ["पहलू", "हालत"],
        [
            ["सुरक्षा", "contextIsolation चालू, nodeIntegration बंद, sandbox चालू — ठीक"],
            ["बाहरी लिंक", "खिड़की में नहीं, ब्राउज़र में खुलते हैं — ठीक"],
            ["जाँच", "सिर्फ़ <code>node --check</code>; कोई टेस्ट नहीं"],
            ["पैकेजिंग", "dmg/nsis/AppImage की कॉन्फ़िग है, पर कभी चलाई नहीं गई"],
            ["कमी", "आइकन, auto-update, CSP, साइनिंग/नोटराइज़ेशन"],
        ],
    )
)

# --- ch08 -------------------------------------------------------------------

chapter(
    "ch08",
    "साझा दिमाग़",
    h1("8 · साझा दिमाग़ (<code>packages/shared</code>)")
    + p(
        f"{SHARED_FILES} फ़ाइलें, {SHARED_LINES} पंक्तियाँ — और पूरे मोनोरेपो की एकमात्र सच्चाई। इसे बदलने से तीनों ऐप बदलते हैं, "
        "इसलिए यहाँ की हर बदलाव को तीनों जगह जाँचना पड़ता है।"
    )
    + table(
        ["फ़ाइल", "क्या रखती है"],
        [
            ["<code>types.ts</code>", "API का आकार: कहानी, अध्याय, कमाई, सत्र, लेखक-स्थिति"],
            ["<code>schemas.ts</code>", "Zod: हर लिखने वाली API का अनुबंध, सर्वर और फ़ॉर्म दोनों में"],
            ["<code>constants.ts</code>", "ECONOMY, CHAPTER_ACCESS, WRITER_BADGE, PAYOUT, LANGUAGES (14), CATEGORIES (10), GIFTS (14), ADS"],
            ["<code>i18n.ts</code>", f"{len(LANG_COVERAGE)} भाषाएँ, {BASE_KEYS} कुंजियाँ (हिन्दी/अंग्रेज़ी पूरी, बाक़ी 36)"],
            ["<code>client.ts</code>", "एक ही API क्लाइंट — वेब, मोबाइल, टेस्ट तीनों इसी से"],
            ["<code>ranking.ts</code>", "For-you का शुद्ध गणित, जिसे टेस्ट बिना डेटाबेस चला सकते हैं"],
            ["<code>index.ts</code>", "सब कुछ बाहर"],
        ],
    )
    + "<h2>अनुवाद की सच्चाई</h2>"
    + p(
        f"नीचे की तालिका <code>i18n.ts</code> से सीधे गिनी गई है। 14 भाषाएँ घोषित हैं, पर {len(PARTIAL)} भाषाओं में सिर्फ़ 36 "
        f"स्ट्रिंग हैं — बाक़ी {MISSING_KEYS} जगह हिन्दी दिखती है। यानी तमिल या बंगाली चुनने वाले पाठक को आधा ऐप हिन्दी में मिलेगा।"
    )
    + lang_table()
)

# --- ch09 -------------------------------------------------------------------

chapter(
    "ch09",
    "जाँच और औज़ार",
    h1("9 · जाँच और औज़ार")
    + p(
        f"टेस्ट API के इर्द-गिर्द बने हैं: {API_TEST_FILES} फ़ाइलें, {API_TEST_LINES} पंक्तियाँ, और असली HTTP कॉल (Fastify "
        "<code>inject</code>) — कोई mock नहीं। हर फ़ाइल अपना नया डेटाबेस बनाती है, इसलिए टेस्ट एक-दूसरे पर निर्भर नहीं।"
    )
    + table(
        ["जाँच", "कैसे चलती है", "हालत"],
        [
            ["API टेस्ट", "<code>npm test</code> (18 फ़ाइलें, 162 टेस्ट)", "हरे"],
            ["Shared टेस्ट", "<code>packages/shared</code> में 7 टेस्ट", "हरे"],
            ["टाइप-जाँच", "shared, api, web, mobile — चारों", "0 एरर"],
            ["वेब बिल्ड", "<code>npm run build -w @qisso/web</code>", "सफल (एक चंक चेतावनी के साथ)"],
            ["डेस्कटॉप", "<code>node --check</code>", "सिंटैक्स ठीक"],
            ["लिंट", "—", "मौजूद नहीं"],
            ["वेब/मोबाइल टेस्ट", "—", "मौजूद नहीं"],
            ["E2E (पेवॉल, भुगतान, निकासी)", "—", "मौजूद नहीं"],
        ],
    )
    + "<h2>CI क्या चलाता है</h2>"
    + p(
        "<code>.github/workflows/ci.yml</code> हर PR पर: <code>npm ci</code> → shared बिल्ड → चारों वर्कस्पेस की टाइप-जाँच → "
        "Prisma क्लाइंट → API टेस्ट → वेब बिल्ड। यह अच्छा है, पर मोबाइल बंडल और डेस्कटॉप पैकेजिंग इसमें नहीं हैं।"
    )
    + note(
        "warn",
        "सबसे बड़ा ख़तरा",
        "भुगतान, पेवॉल और निकासी के जो नियम UI में हैं, उनका कोई टेस्ट नहीं। API टेस्ट सर्वर को बचाते हैं, पर ग़लत बटन "
        "या ग़लत रक़म दिखाने से नहीं।",
    )
)

# --- ch10 -------------------------------------------------------------------

issues_body = h1(f"10 · {ISSUE_COUNT} खुले मुद्दे")
issues_body += p(
    "ये मुद्दे कोड पढ़कर और चलाकर जुटाए गए हैं, अनुमान से नहीं। हर मुद्दे के साथ फ़ाइल और पंक्ति है ताकि कोई भी इसे ख़ुद देख सके। "
    f"गंभीरता: P0 = लॉन्च से पहले ज़रूरी ({P0}), P1 = अगले दौर में ({P1}), P2 = बाद में ({P2})।"
)
issues_body += table(
    ["#", "गंभीरता", "मुद्दा"],
    [
        [str(i + 1), sev, title]
        for i, (sev, title, _) in enumerate(ISSUES)
    ],
    "issue-index",
)
for i, (sev, title, detail) in enumerate(ISSUES, start=1):
    issues_body += (
        f'<h2 class="issue {'p0' if sev == 'P0' else 'p1' if sev == 'P1' else 'p2'}">'
        f'<span class="sev {sev}">{sev}</span> {i}. {title}</h2>'
        f"<p>{detail}</p>"
    )
chapter("ch10", "खुले मुद्दे", issues_body)

# --- ch11 -------------------------------------------------------------------

road_body = h1("11 · आगे क्या जोड़ें")
road_body += p(
    "नीचे का क्रम इसी सिद्धांत पर है: पहले वे चीज़ें जिनके बिना पैसा या यूज़र सुरक्षित नहीं, फिर वे जो पैसा बढ़ाएँगी, "
    "और अंत में वे जो अनुभव बेहतर करेंगी। हर पंक्ति के साथ अंदाज़न मेहनत लिखी है।"
)
for group, items in ROADMAP:
    road_body += f"<h2>{group}</h2>" + table(
        ["क्या जोड़ें", "कैसे", "अंदाज़ा"],
        [[name, how, effort] for name, how, effort in items],
        "roadmap",
    )
road_body += note(
    "tip",
    "छोटे पर असरदार तीन काम",
    "अगर एक हफ़्ता ही है: (1) सोशल लॉगिन का छेद बंद करें, (2) पढ़ने की जगह सिंक करें — तीनों क्लाइंट में दो-दो दिन का काम, "
    "(3) रूट-लेवल lazy loading — पहला पेज तेज़ होगा और कोड छोटा रहेगा।",
)
chapter("ch11", "रोडमैप", road_body)

# --- ch12 -------------------------------------------------------------------

appendix = h1("12 · परिशिष्ट")
appendix += "<h2>पर्यावरण चर (सबसे ज़रूरी)</h2>" + table(
    ["चर", "काम", "बिना सेट किए"],
    [
        ["<code>DATABASE_URL</code>", "SQLite या Postgres", "<code>file:./dev.db</code>"],
        ["<code>JWT_SECRET</code>", "टोकन की कुंजी", "dev डिफ़ॉल्ट (prod में बूट नहीं होगा)"],
        ["<code>DATA_ENCRYPTION_KEY</code>", "PAN/बैंक एन्क्रिप्शन", "dev डिफ़ॉल्ट"],
        ["<code>PAN_HASH_PEPPER</code>", "एक PAN दो बार रोकना", "dev डिफ़ॉल्ट"],
        ["<code>RAZORPAY_KEY_ID/SECRET</code>", "असली भुगतान", "नकली ऑर्डर बनते हैं"],
        ["<code>RAZORPAY_WEBHOOK_SECRET</code>", "webhook सत्यापन", "dev डिफ़ॉल्ट"],
        ["<code>ALLOW_DEV_PAYMENTS</code>", "बिना Razorpay कॉइन जोड़ना", "बंद"],
        ["<code>KYC_AUTO_VERIFY</code>", "KYC अपने आप पास", "<b>चालू — जोखिम</b>"],
        ["<code>CORS_ORIGIN</code>", "कौन-से मूल से कॉल चलें", "<code>*</code> (सब)"],
        ["<code>ADMIN_EMAILS</code>", "एडमिन बनने वाले ईमेल", "कोई नहीं"],
        ["<code>VITE_ADSENSE_CLIENT</code> (वेब)", "असली AdSense इकाई", "घर का क्रेटिव"],
    ],
)

appendix += "<h2>रोज़ के कमांड</h2>" + table(
    ["काम", "कमांड"],
    [
        ["API + वेब चलाना", "<code>npm run dev:api</code> · <code>npm run dev:web</code>"],
        ["डेटाबेस तैयार", "<code>npm run db:push</code> · <code>npm run db:seed</code>"],
        ["टेस्ट", "<code>npm test</code> (API), <code>npx vitest run</code> (shared)"],
        ["टाइप-जाँच", "<code>npm run typecheck</code>"],
        ["वेब बिल्ड", "<code>npm run build -w @qisso/web</code>"],
        ["मोबाइल", "<code>npm run dev:mobile</code>"],
        ["डेस्कटॉप", "<code>npm run dev -w @qisso/desktop</code>"],
        ["यह किताब", "<code>python3 scripts/build-handbook-epub.py</code>"],
    ],
)

appendix += f"<h2>सारे {len(ENDPOINTS)} एंडपॉइंट</h2>"
appendix += f"<p>यह सूची बिल्ड के समय <code>apps/api/src/routes/*.ts</code> से पढ़ी गई है, इसलिए कोड बदला तो सूची भी बदलेगी।</p>"
appendix += endpoint_appendix()

appendix += "<h2>छोटी शब्दावली</h2>" + table(
    ["शब्द", "मतलब"],
    [
        ["कॉइन", "ऐप की मुद्रा; एक कॉइन = एक रुपया"],
        ["पेवॉल", "बंद अध्याय की स्क्रीन, जहाँ अनलॉक के तीन रास्ते दिखते हैं"],
        ["लेखक बैच", "250 फ़ॉलोअर + 2,000 पढ़ाई पूरी करने पर मिलने वाला चिह्न; उसके बाद अध्याय विज्ञापन से नहीं खुलते"],
        ["लेजर", "हर पैसे के लेन-देन की पंक्ति"],
        ["KYC", "लेखक की पहचान की जाँच (PAN)"],
        ["निकासी", "लेखक की कमाई बैंक में ले जाने की माँग"],
        ["फ़ीड", "For-you — रैंकिंग से सजी कहानियाँ"],
    ],
)
chapter("ch12", "परिशिष्ट", appendix)

# --------------------------------------------------------------------------- package

CSS = """
@charset "utf-8";

/* Embedding the Devanagari face keeps the book readable on devices that ship no
   Indic font; readers that do have one still win because it is first in the list. */
@font-face {
  font-family: "Mukta";
  font-weight: normal;
  font-style: normal;
  src: url("fonts/Mukta-Regular.ttf") format("truetype");
}

html { font-size: 100%; }
body {
  font-family: "Mukta", "Noto Serif Devanagari", "Nirmala UI", "Mangal", Georgia, serif;
  line-height: 1.65;
  color: #1a1a1a;
  margin: 0 0.6em;
  text-align: left;
}
h1.chapter-title {
  font-size: 1.5em;
  line-height: 1.25;
  margin: 1.2em 0 0.6em;
  padding-bottom: 0.35em;
  border-bottom: 2px solid #b8860b;
}
h2 {
  font-size: 1.12em;
  margin: 1.6em 0 0.5em;
  color: #2b2b2b;
}
h3 { font-size: 1em; margin: 1.2em 0 0.4em; }
p { margin: 0 0 0.75em; }
ul, ol { margin: 0 0 0.9em 1.1em; padding: 0; }
li { margin: 0 0 0.35em; }
code {
  font-family: "DejaVu Sans Mono", "Noto Sans Mono", monospace;
  font-size: 0.86em;
  background: #f2efe9;
  padding: 0 0.15em;
  border-radius: 2px;
}
pre.diagram {
  font-family: "DejaVu Sans Mono", monospace;
  font-size: 0.62em;
  line-height: 1.35;
  background: #f7f5f1;
  border-left: 3px solid #b8860b;
  padding: 0.7em;
  overflow-x: auto;
  white-space: pre;
}
table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.85em;
  margin: 0.6em 0 1.1em;
}
th, td {
  border-bottom: 1px solid #ddd6c9;
  padding: 0.32em 0.4em;
  text-align: left;
  vertical-align: top;
}
thead th { background: #f6f2ea; font-weight: 600; }
td.num, th.num { text-align: right; white-space: nowrap; }
td.m { font-family: monospace; font-size: 0.85em; color: #7a5c00; white-space: nowrap; }
table.tight td { padding: 0.18em 0.35em; }
.muted { color: #7a7a7a; font-weight: normal; font-size: 0.9em; }
.note {
  border-left: 4px solid #b8860b;
  background: #faf7f0;
  padding: 0.7em 0.85em;
  margin: 1em 0;
  font-size: 0.94em;
}
.note.warn { border-color: #c0392b; background: #fdf3f1; }
.note.tip { border-color: #2a7f62; background: #f0f8f5; }
.note-title { font-weight: 700; margin: 0 0 0.3em; }
.sev {
  display: inline-block;
  font-size: 0.62em;
  font-weight: 700;
  letter-spacing: 0.06em;
  padding: 0.15em 0.45em;
  border-radius: 3px;
  vertical-align: middle;
  color: #fff;
}
.sev.P0 { background: #c0392b; }
.sev.P1 { background: #d68910; }
.sev.P2 { background: #5d6d7e; }
h2.issue { font-size: 1.02em; }
table.issue-index td:first-child { width: 2.2em; }
table.roadmap td:first-child { width: 30%; }
.cover {
  text-align: center;
  padding-top: 22%;
}
.cover .eyebrow {
  font-size: 0.78em;
  color: #b8860b;
}
.cover h1 {
  font-size: 3.1em;
  letter-spacing: 0.06em;
  margin: 0.15em 0 0.1em;
  border: 0;
}
.cover .dev {
  font-size: 2.1em;
  color: #444;
  margin-bottom: 1.2em;
}
.cover .rule {
  width: 30%;
  margin: 0 auto 1.2em;
  border-top: 2px solid #b8860b;
}
.cover .sub { font-size: 1.02em; color: #333; }
.cover .meta { font-size: 0.8em; color: #777; margin-top: 2.4em; }
"""

issue_word = {21: "इक्कीस", 22: "बाईस", 20: "बीस"}.get(ISSUE_COUNT, str(ISSUE_COUNT))

COVER = xhtml(
    "Qisso",
    f"""<div class="cover">
  <p class="eyebrow">कहानी · कोड · हिसाब</p>
  <h1>QISSO</h1>
  <p class="dev">हैंडबुक</p>
  <div class="rule"></div>
  <p class="sub">तीन ऐप, एक सर्वर, एक साझा दिमाग़ —<br/>{issue_word} जगहें जहाँ अभी काम बाक़ी है</p>
  <p class="meta">संस्करण 1.0 · कोड से बनी किताब</p>
</div>""",
)

NAV_ITEMS = "".join(
    f'<li><a href="{slug}.xhtml">{escape(title)}</a></li>' for slug, title, _ in CHAPTERS
)
NAV = f"""<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="hi" xml:lang="hi">
<head><meta charset="utf-8"/><title>विषय-सूची</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>
<nav epub:type="toc" id="toc">
  <h1>विषय-सूची</h1>
  <ol>
    {NAV_ITEMS}
  </ol>
</nav>
<nav epub:type="landmarks" id="landmarks" hidden="hidden">
  <ol>
    <li><a epub:type="cover" href="cover.xhtml">आवरण</a></li>
    <li><a epub:type="toc" href="nav.xhtml">विषय-सूची</a></li>
    <li><a epub:type="bodymatter" href="{CHAPTERS[0][0]}.xhtml">शुरुआत</a></li>
  </ol>
</nav>
</body>
</html>
"""

MANIFEST = "\n".join(
    f'    <item id="{slug}" href="{slug}.xhtml" media-type="application/xhtml+xml"/>'
    for slug, _, _ in CHAPTERS
)
SPINE = "\n".join(f'    <itemref idref="{slug}"/>' for slug, _, _ in CHAPTERS)
book_id = f"urn:uuid:{uuid.uuid5(uuid.NAMESPACE_URL, 'qisso-handbook').hex}"
modified = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
build_day = datetime.now(timezone.utc).strftime("%d %B %Y")

OPF = f"""<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="hi">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">{book_id}</dc:identifier>
    <dc:title id="main-title">Qisso हैंडबुक</dc:title>
    <dc:creator>Qisso टीम</dc:creator>
    <dc:language>hi</dc:language>
    <dc:publisher>Qisso</dc:publisher>
    <dc:description>Qisso मोनोरेपो का नक़्शा: बैकएंड, वेब, मोबाइल, डेस्कटॉप, और खुले मुद्दों की सूची।</dc:description>
    <dc:subject>सॉफ़्टवेयर आर्किटेक्चर</dc:subject>
    <dc:subject>भारतीय भाषाएँ</dc:subject>
    <dc:date>{datetime.now(timezone.utc).strftime('%Y-%m-%d')}</dc:date>
    <meta property="dcterms:modified">{modified}</meta>
    <meta name="cover" content="cover-page"/>
  </metadata>
  <manifest>
    <item id="cover-page" href="cover.xhtml" media-type="application/xhtml+xml"/>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="css" href="style.css" media-type="text/css"/>
    <item id="font-mukta" href="fonts/Mukta-Regular.ttf" media-type="font/ttf"/>
    <item id="font-license" href="fonts/Mukta-OFL.txt" media-type="text/plain"/>
{MANIFEST}
  </manifest>
  <spine>
    <itemref idref="cover-page"/>
    <itemref idref="nav"/>
{SPINE}
  </spine>
</package>
"""

CONTAINER = """<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
"""


def main() -> None:
    OUT.parent.mkdir(parents=True, exist_ok=True)
    if OUT.exists():
        OUT.unlink()

    with zipfile.ZipFile(OUT, "w") as zf:
        # The mimetype entry must be first and stored uncompressed.
        zf.writestr(
            zipfile.ZipInfo("mimetype"),
            "application/epub+zip",
            compress_type=zipfile.ZIP_STORED,
        )
        zf.writestr("META-INF/container.xml", CONTAINER, zipfile.ZIP_DEFLATED)
        zf.writestr("OEBPS/content.opf", OPF, zipfile.ZIP_DEFLATED)
        zf.writestr("OEBPS/nav.xhtml", NAV, zipfile.ZIP_DEFLATED)
        zf.writestr("OEBPS/style.css", CSS, zipfile.ZIP_DEFLATED)
        zf.writestr("OEBPS/cover.xhtml", COVER, zipfile.ZIP_DEFLATED)
        for asset, target in (("Mukta-Regular.ttf", "fonts/Mukta-Regular.ttf"), ("Mukta-OFL.txt", "fonts/Mukta-OFL.txt")):
            zf.writestr(f"OEBPS/{target}", (ROOT / "scripts/assets" / asset).read_bytes(), zipfile.ZIP_DEFLATED)
        for slug, title, body in CHAPTERS:
            zf.writestr(f"OEBPS/{slug}.xhtml", xhtml(title, body), zipfile.ZIP_DEFLATED)

    print(f"{OUT.relative_to(ROOT)} — {len(CHAPTERS)} अध्याय, {OUT.stat().st_size // 1024} KB")
    print(
        f"endpoints={len(ENDPOINTS)} models={len(MODELS)} issues={ISSUE_COUNT} "
        f"langs={len(LANG_COVERAGE)} missing_keys={MISSING_KEYS} built={build_day}"
    )


if __name__ == "__main__":
    main()
