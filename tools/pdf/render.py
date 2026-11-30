#!/usr/bin/env python3
"""Render a CV or cover letter to PDF with fixed, embedded fonts, then check it.

Usage: python3 tools/pdf/render.py <input.json> <output.pdf>
Prints JSON: {"pdf": path, "claims": [...], "check": {...}}. Exit code 2 when
the check fails, 1 on any error. A failure must stop the document being
marked ready; the readiness gate in agent-api re-checks page counts.

Input (fake example in fixtures/):
  cv:            {"kind": "cv", "name", "headline", "contact": [..],
                  "sections": [{"title", "items": [{"heading", "subheading", "dates",
                  "bullets": [{"text", "fact_ids": [..]}]}]}]}
  cover_letter:  {"kind": "cover_letter", "name", "employer", "date", "greeting",
                  "paragraphs": [{"text", "fact_ids": [..]}], "closing"}
"""
import json
import os
import re
import sys
from xml.sax.saxutils import escape

FONT_DIR = os.environ.get("ORBIT_FONT_DIR", "/usr/share/fonts/truetype/dejavu")
FONTS = {"Body": "DejaVuSans.ttf", "Bold": "DejaVuSans-Bold.ttf"}
PAGE_LIMIT = {"cv": 2, "cover_letter": 1}


class RenderError(Exception):
    pass


def register_fonts():
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont

    for name, file in FONTS.items():
        path = os.path.join(FONT_DIR, file)
        if not os.path.isfile(path):
            raise RenderError(f"font missing: {file} (set ORBIT_FONT_DIR or install fonts-dejavu-core)")
        pdfmetrics.registerFont(TTFont(name, path))


def styles():
    from reportlab.lib.styles import ParagraphStyle

    return {
        "name": ParagraphStyle("name", fontName="Bold", fontSize=17, leading=21, spaceAfter=2),
        "headline": ParagraphStyle("headline", fontName="Body", fontSize=10.5, leading=14, spaceAfter=2),
        "contact": ParagraphStyle("contact", fontName="Body", fontSize=9, leading=12, spaceAfter=8),
        "h": ParagraphStyle("h", fontName="Bold", fontSize=11, leading=14, spaceBefore=8, spaceAfter=3),
        "item": ParagraphStyle("item", fontName="Bold", fontSize=10, leading=13, spaceBefore=4),
        "sub": ParagraphStyle("sub", fontName="Body", fontSize=9, leading=12),
        "bullet": ParagraphStyle("bullet", fontName="Body", fontSize=9.5, leading=12.5, leftIndent=10, bulletIndent=0),
        "p": ParagraphStyle("p", fontName="Body", fontSize=10.5, leading=15, spaceAfter=9),
    }


def claim(c):
    if not isinstance(c, dict) or not isinstance(c.get("text"), str):
        raise RenderError("each claim needs text and fact_ids")
    return {"text": c["text"], "fact_ids": list(c.get("fact_ids") or [])}


def build(doc, out):
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

    kind = doc.get("kind")
    if kind not in PAGE_LIMIT:
        raise RenderError("kind must be cv or cover_letter")
    s = styles()
    story, claims = [], []
    P = lambda text, st, **kw: Paragraph(escape(str(text)), s[st], **kw)
    story.append(P(doc["name"], "name"))
    if kind == "cv":
        if doc.get("headline"):
            story.append(P(doc["headline"], "headline"))
        if doc.get("contact"):
            story.append(P("  ·  ".join(doc["contact"]), "contact"))
        for sec in doc.get("sections", []):
            story.append(P(sec["title"], "h"))
            for it in sec.get("items", []):
                head = " — ".join(x for x in [it.get("heading"), it.get("dates")] if x)
                if head:
                    story.append(P(head, "item"))
                if it.get("subheading"):
                    story.append(P(it["subheading"], "sub"))
                for b in it.get("bullets", []):
                    c = claim(b)
                    claims.append(c)
                    story.append(Paragraph(escape(c["text"]), s["bullet"], bulletText="•"))
    else:
        story.append(P(doc.get("date", ""), "contact"))
        story.append(P(doc.get("greeting", "Dear Hiring Team,"), "p"))
        for p in doc.get("paragraphs", []):
            c = claim(p)
            claims.append(c)
            story.append(P(c["text"], "p"))
        story.append(Spacer(1, 4))
        story.append(P(doc.get("closing", "Kind regards,"), "p"))
        story.append(P(doc["name"], "p"))
    pdf = SimpleDocTemplate(out, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=16 * mm, bottomMargin=16 * mm,
                            title=f"{doc['name']} - {kind.replace('_', ' ')}", author=doc["name"], invariant=1)
    pdf.build(story)
    return claims


def norm(t):
    return re.sub(r"\s+", " ", t or "").strip().lower()


def check(path, doc):
    from pypdf import PdfReader

    result = {"exists": False, "pages": 0, "text_ok": False, "employer_found": False, "problems": []}
    if not os.path.isfile(path) or os.path.getsize(path) == 0:
        result["problems"].append("PDF was not created")
        return result
    result["exists"] = True
    reader = PdfReader(path)
    result["pages"] = len(reader.pages)
    text = norm(" ".join((p.extract_text() or "") for p in reader.pages))
    limit = PAGE_LIMIT[doc["kind"]]
    if result["pages"] < 1 or result["pages"] > limit:
        result["problems"].append(f"{result['pages']} pages (limit {limit})")
    result["text_ok"] = len(text) > 50 and norm(doc["name"]) in text
    if not result["text_ok"]:
        result["problems"].append("text not extractable")
    employer = doc.get("employer")
    result["employer_found"] = bool(employer) and norm(employer) in text
    if doc["kind"] == "cover_letter" and not result["employer_found"]:
        result["problems"].append("employer name not found")
    return result


def main(argv):
    if len(argv) != 3:
        print(__doc__, file=sys.stderr)
        return 1
    src, out = argv[1], argv[2]
    try:
        with open(src, encoding="utf-8") as f:
            doc = json.load(f)
        if not doc.get("name"):
            raise RenderError("name is required")
        register_fonts()
        claims = build(doc, out)
        result = check(out, doc)
    except (RenderError, KeyError, ValueError, OSError) as e:
        print(json.dumps({"pdf": None, "error": str(e), "check": {"exists": False, "pages": 0, "text_ok": False, "employer_found": False}}))
        return 1
    print(json.dumps({"pdf": out, "claims": claims, "check": result}))
    return 0 if not result["problems"] else 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
