"""Turn the resume PDF into searchable Markdown and the downloadable resume. Requires pdftotext (Poppler)."""

import re
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
KNOWLEDGE = ROOT / "content" / "knowledge"
PDF = ROOT / "Shiv_Kumar_Resume.pdf"
SECTIONS = {"ABOUT ME", "SKILLS", "WORK EXPERIENCE", "PERSONAL PROJECTS"}


def main() -> None:
    extracted = subprocess.check_output(
        ["pdftotext", "-enc", "UTF-8", "-raw", str(PDF), "-"], encoding="utf-8"
    )
    if not extracted.strip():
        raise ValueError("The resume has no extractable text")
    lines = []
    for line in extracted.strip().splitlines():
        line = line.strip()
        if not line:
            continue
        if line in SECTIONS:
            line = "\n## " + line.title()
        elif line.startswith("ACADEMIC BACKGROUND"):
            line = "\n## Academic Background\n" + line.removeprefix("ACADEMIC BACKGROUND").strip()
        elif re.match(r"^\d+\. ", line) or re.search(r"\d{2}/\d{4} - ", line):
            line = "\n### " + line.removesuffix(" Repo")
        elif line.startswith("• "):
            line = "- " + line.removeprefix("• ")
        elif " - " in line and re.match(r"^[A-Z][^()]* \(.*\)( - POC)?$", line):
            # A product heading inside a job, e.g. "Aureus - AI Trading Academy (FastAPI, ...)"
            line = "\n#### " + line
        lines.append(line)
    resume = "---\ntitle: Shiv Kumar Resume\n---\n\n# Shiv Kumar Resume\n\n" + "\n".join(lines) + "\n"
    (KNOWLEDGE / "resume.md").write_text(resume, encoding="utf-8")
    shutil.copyfile(PDF, ROOT / "frontend" / "public" / "resume.pdf")


if __name__ == "__main__":
    main()
