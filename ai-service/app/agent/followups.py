"""Choose follow-up chips whose answers exist in the current portfolio snapshot.

Every candidate is built from one concrete piece of content (a guide's numbered question with its
answer passage, a project's stack or metrics, a job, the skills), so clicking it always leads to
something the agent can find. Candidates are dropped when this turn already cited their answer or
when they repeat something the visitor already asked, and they stay on the current project.
"""

import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Any

from app.rag.bm25 import tokenize
from app.rag.chunker import Chunk

MAX_FOLLOWUPS = 2
MAX_FOLLOWUP_CHARS = 100
_DUPLICATE_OVERLAP = 0.5
_GUIDE_QUESTION = re.compile(r"Q\d+\.\s+(.+)")
# Title words too common to identify a project on their own ("AI Agent", "Backend").
_GENERIC_TITLE_TERMS = frozenset(tokenize("ai agent agents backend system tool project app"))


@dataclass(frozen=True)
class _Candidate:
    text: str
    answered_by: frozenset[str]  # chunk ids holding the answer; cited this turn = already answered
    # Term sets naming the chip's topic; a question containing all terms of one already covered it.
    covers: tuple[frozenset[str], ...] = ()


def _terms(*phrases: str) -> tuple[frozenset[str], ...]:
    return tuple(frozenset(tokenize(p)) for p in phrases if tokenize(p))


def _short_title(project: dict[str, Any]) -> str:
    return str(project.get("title", "")).split(" — ")[0].strip()


def _title_terms(project: dict[str, Any]) -> set[str]:
    return set(tokenize(str(project.get("title", "")))) - _GENERIC_TITLE_TERMS


def _clean_question(heading: str) -> str:
    """Keep an interview heading's question and drop trailing orders like "Give numbers."."""
    question = heading.strip()
    mark = question.find("?")
    return question[: mark + 1] if mark != -1 else question


def _is_repeat(text: str, asked: list[set[str]]) -> bool:
    terms = set(tokenize(text))
    if not terms:
        return True
    return any(
        previous and len(terms & previous) / len(terms | previous) >= _DUPLICATE_OVERLAP
        for previous in asked
    )


def _current_project(
    projects: list[dict[str, Any]], cited: list[Chunk], topic_terms: set[str]
) -> dict[str, Any] | None:
    by_slug = {p.get("slug"): p for p in projects}
    slug = next((c.project for c in cited if c.project in by_slug), None)
    if slug:
        return by_slug[slug]
    best, best_overlap = None, 0
    for project in projects:
        overlap = len(_title_terms(project) & topic_terms)
        if overlap > best_overlap:
            best, best_overlap = project, overlap
    return best


def _guide_questions(project: dict[str, Any], chunks: Sequence[Chunk]) -> list[_Candidate]:
    """The project guide's numbered questions that have an answer passage under them."""
    answers: dict[str, set[str]] = {}
    for chunk in chunks:
        if chunk.project != project.get("slug") or not chunk.body.strip():
            continue
        match = _GUIDE_QUESTION.fullmatch(chunk.section.split(" › ")[-1])
        if match:
            answers.setdefault(_clean_question(match[1]), set()).add(chunk.id)
    title = _short_title(project)
    names = _title_terms(project)
    out = []
    for question, ids in answers.items():
        # Name the project unless the question already does ("Why does Dexter …?").
        text = question if names & set(tokenize(question)) else f"{title} — {question}"
        out.append(_Candidate(text, frozenset(ids)))
    return out


def _kind(chunk_id: str) -> str:
    """'profile#exp-Acme' -> 'profile#exp'; markdown chunk ids keep their document."""
    return chunk_id.split("-", 1)[0] if chunk_id.startswith("profile#") else chunk_id


def _project_intro(project: dict[str, Any]) -> _Candidate:
    names = frozenset(_title_terms(project))
    return _Candidate(
        f"What does {_short_title(project)} do?",
        frozenset({f"profile#project-{project['slug']}"}),
        (names,) if names else (),
    )


def grounded_questions(
    profile: dict[str, Any],
    chunks: Sequence[Chunk],
    source_ids: Iterable[str],
    questions: list[str],
) -> list[str]:
    asked = [set(tokenize(q)) for q in questions]
    topic_terms = asked[-1] if asked else set()
    cited_ids = set(source_ids)
    by_id = {c.id: c for c in chunks}
    for chunk in chunks:
        by_id.setdefault(f"{chunk.doc_id}#doc", chunk)
    cited = [by_id[key] for key in cited_ids if key in by_id]

    projects: list[dict[str, Any]] = [p for p in profile.get("projects", []) if p.get("slug")]
    project = _current_project(projects, cited, topic_terms)
    # Projects with a long-form write-up have the most to say, so they are suggested first.
    documented = {c.project for c in chunks if c.project and c.doc_id != "profile"}
    by_depth = sorted(
        (p for p in projects if p.get("tagline")),
        key=lambda p: (p["slug"] not in documented, not p.get("featured")),
    )
    candidates: list[_Candidate] = []

    if project:
        slug = project["slug"]
        title = _short_title(project)
        profile_chunk = frozenset({f"profile#project-{slug}"})
        guide = _guide_questions(project, chunks)
        guide.sort(key=lambda c: len(topic_terms & set(tokenize(c.text))), reverse=True)
        candidates.extend(guide)
        if project.get("metrics"):
            candidates.append(
                _Candidate(
                    f"What results did you measure for {title}?",
                    profile_chunk,
                    _terms("results", "metrics", "numbers"),
                )
            )
        if project.get("stack"):
            candidates.append(
                _Candidate(
                    f"Which technologies did you use for {title}?",
                    profile_chunk,
                    _terms("stack", "technologies", "tech", "built with"),
                )
            )
        # Then projects that share a tag with this one, closest first.
        tags = {t.lower() for t in project.get("tags", [])}
        related = [
            p
            for p in projects
            if p["slug"] != slug
            and p.get("tagline")
            and tags & {t.lower() for t in p.get("tags", [])}
        ]
        related.sort(key=lambda p: len(tags & {t.lower() for t in p.get("tags", [])}), reverse=True)
        candidates.extend(_project_intro(p) for p in related)
        candidates.extend(_project_intro(p) for p in by_depth if p["slug"] != slug)
    else:
        general = [_project_intro(p) for p in by_depth]
        for job in profile.get("experience", []):
            company = job.get("company")
            if company and (job.get("summary") or job.get("highlights")):
                general.append(
                    _Candidate(
                        f"What did you work on at {company}?",
                        frozenset({f"profile#exp-{company}"}),
                        _terms(company),
                    )
                )
        skill_ids = frozenset(
            f"profile#skills-{g.get('category', '')}"
            for g in profile.get("skills", [])
            if g.get("items")
        )
        if skill_ids:
            general.append(
                _Candidate(
                    "Which technical skills do you use?", skill_ids, _terms("skills", "tech stack")
                )
            )
        # Stable sort: closest to the current question first, then the same kind of thing this
        # turn cited (another job after a job), then the default order.
        cited_kinds = {_kind(i) for i in cited_ids}
        general.sort(
            key=lambda c: (
                len(topic_terms & set(tokenize(c.text))),
                any(_kind(i) in cited_kinds for i in c.answered_by),
            ),
            reverse=True,
        )
        candidates.extend(general)

    chosen: list[str] = []
    for candidate in candidates:
        if len(chosen) == MAX_FOLLOWUPS:
            break
        if (
            len(candidate.text) > MAX_FOLLOWUP_CHARS
            or candidate.answered_by & cited_ids
            or any(topic <= previous for topic in candidate.covers for previous in asked)
            or _is_repeat(candidate.text, asked)
            or _is_repeat(candidate.text, [set(tokenize(c)) for c in chosen])
        ):
            continue
        chosen.append(candidate.text)
    return chosen
