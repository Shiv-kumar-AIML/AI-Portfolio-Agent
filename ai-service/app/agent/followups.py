"""Choose follow-ups whose answers exist in the current portfolio snapshot."""

import re
from collections.abc import Iterable, Sequence
from typing import Any

from app.rag.bm25 import tokenize
from app.rag.chunker import Chunk


def grounded_questions(
    profile: dict[str, Any],
    chunks: Sequence[Chunk],
    source_ids: Iterable[str],
    questions: list[str],
) -> list[str]:
    asked = {" ".join(tokenize(q)) for q in questions}
    topic = questions[-1] if questions else ""
    terms = set(tokenize(topic))
    candidates: list[str] = []
    by_id = {c.id: c for c in chunks}
    for chunk in chunks:
        by_id.setdefault(f"{chunk.doc_id}#doc", chunk)
    cited = [by_id[key] for key in source_ids if key in by_id]
    projects = profile.get("projects", [])
    slug = next((c.project for c in cited if c.project), None)
    if not slug:
        slug = next(
            (p["slug"] for p in projects if p.get("title") and p["title"].lower() in topic.lower()),
            None,
        )
    project = next((p for p in projects if p["slug"] == slug), None)
    if project:
        title = project["title"].split(" — ")[0]
        # The numbered interview questions are headings above actual answer passages.
        # Rank within this project so a shared term like "memory" cannot switch guides.
        guide_questions = {}
        for chunk in chunks:
            if chunk.project != slug or not chunk.body.strip():
                continue
            heading = chunk.section.split(" › ")[-1]
            match = re.fullmatch(r"Q\d+\. (.+)", heading)
            if match:
                question = match[1]
                score = len(terms.intersection(tokenize(question)))
                guide_questions[question] = score
        for question in sorted(guide_questions, key=guide_questions.__getitem__, reverse=True):
            if " ".join(tokenize(question)) not in asked:
                candidates.append(f"{title} — {question}")
        if project.get("stack"):
            candidates.append(f"Which technologies did you use for {title}?")
        if project.get("metrics"):
            candidates.append(f"What results did you measure for {title}?")
    for job in profile.get("experience", []):
        if job.get("company") and (job.get("summary") or job.get("highlights")):
            candidates.append(f"What did you work on at {job['company']}?")
    candidates.extend(
        f"What does {p['title']} do?" for p in projects if p.get("title") and p.get("tagline")
    )
    if any(g.get("items") for g in profile.get("skills", [])):
        candidates.append("Which technical skills do you use?")
    if not project:
        candidates.sort(key=lambda q: len(terms.intersection(tokenize(q))), reverse=True)
    return [
        q for q in dict.fromkeys(candidates) if len(q) <= 100 and " ".join(tokenize(q)) not in asked
    ][:2]
