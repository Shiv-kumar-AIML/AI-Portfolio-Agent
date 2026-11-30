"""Prepare portfolio chat sources and the downloadable resume. Requires pdftotext (Poppler)."""

import re
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
KNOWLEDGE = ROOT / "content" / "knowledge"
GUIDES = {
    "TRADESMAN_INTERVIEW_GUIDE.md": "ai-tradesman",
    "AUREUS_INTERVIEW_GUIDE.md": "aureus-trading-academy",
}


def main() -> None:
    pdf = ROOT / "Shiv_Kumar_Resume_Updated.pdf"
    extracted = subprocess.check_output(
        ["pdftotext", "-enc", "UTF-8", "-raw", str(pdf), "-"], encoding="utf-8"
    )
    if not extracted.strip():
        raise ValueError("The resume has no extractable text")
    lines = []
    for line in extracted.strip().splitlines():
        if line in {"PROFESSIONAL SUMMARY", "EDUCATION", "SKILLS", "WORK EXPERIENCE", "PROJECTS"}:
            line = "\n## " + line.title()
        elif re.match(r"^\d+\. ", line) or re.search(r"\d{2}/\d{4} - ", line):
            line = "\n### " + line.removesuffix(" Repo")
        lines.append(line)
    resume = "---\ntitle: Shiv Kumar Resume\n---\n\n# Shiv Kumar Resume\n\n" + "\n".join(lines) + "\n"
    (KNOWLEDGE / "resume.md").write_text(resume, encoding="utf-8")
    shutil.copyfile(pdf, ROOT / "frontend" / "public" / "resume.pdf")

    for filename, slug in GUIDES.items():
        body = (ROOT / filename).read_text(encoding="utf-8")
        title = body.splitlines()[0].removeprefix("# ")
        header = f"---\ntitle: {title}\nproject: {slug}\n---\n\n"
        (KNOWLEDGE / "projects" / f"{slug}.md").write_text(header + body, encoding="utf-8")


if __name__ == "__main__":
    main()
