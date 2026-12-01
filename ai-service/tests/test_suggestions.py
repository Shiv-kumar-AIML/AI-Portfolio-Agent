from app.agent.suggestions import SuggestionStreamFilter, parse_suggestions


def _stream(text: str, size: int) -> tuple[str, list[str]]:
    f = SuggestionStreamFilter()
    shown = "".join(f.feed(text[i : i + size]) for i in range(0, len(text), size))
    rest, suggestions = f.finish()
    return shown + rest, suggestions


def test_suggestions_are_split_out_at_any_chunk_size() -> None:
    reply = 'I build agents.\n<suggestions>["Show projects", "Contact you"]</suggestions>'
    for size in (1, 2, 5, 13, 200):
        shown, suggestions = _stream(reply, size)
        assert shown == "I build agents.\n"
        assert suggestions == ["Show projects", "Contact you"]


def test_partial_tag_is_never_shown() -> None:
    f = SuggestionStreamFilter()
    assert f.feed("Hello <sug") == "Hello "
    assert f.feed('gestions>["a"]') == ""
    assert f.finish() == ("", ["a"])


def test_a_lone_angle_bracket_is_released_at_the_end() -> None:
    shown, suggestions = _stream("x < y and a <b", 3)
    assert shown == "x < y and a <b"
    assert suggestions == []


def test_malformed_suggestions_fall_back_to_quoted_strings() -> None:
    assert parse_suggestions('["one", "two",]') == ["one", "two"]
    assert parse_suggestions("- first\n- second") == ["first", "second"]
    assert parse_suggestions('["a", "a", "b", "c", "d"]') == ["a", "b", "c"]


def test_grounded_questions_use_the_cited_guide_and_skip_previous_chips() -> None:
    from app.agent.followups import grounded_questions
    from app.rag.chunker import chunk_markdown
    from app.rag.content import MarkdownDoc

    profile = {"projects": [{"slug": "dexter", "title": "Dexter"}]}
    doc = MarkdownDoc(
        "projects/dexter",
        "Dexter",
        "# Dexter\n## Interviews\n### Q1. How does memory work?\nStored in Postgres.\n"
        "### Q2. How are invoices created?\nFrom the confirmed quote.\n### Q3. Empty question?",
        {"project": "dexter"},
    )
    chunks = chunk_markdown(doc)
    asked = ["Explain memory"]
    items = grounded_questions(profile, chunks, ["projects/dexter#doc"], asked)
    assert items == ["Dexter — How does memory work?", "Dexter — How are invoices created?"]
    assert grounded_questions(profile, chunks, [chunks[0].id], asked + items[:1]) == items[1:]
    assert grounded_questions({}, [], [], asked) == []


def _profile() -> dict[str, object]:
    return {
        "projects": [
            {
                "slug": "ai-tradesman",
                "title": "AI Tradesman — Dexter AI Agent",
                "tagline": "Quotes and invoices from voice.",
                "tags": ["Agents"],
                "stack": ["FastAPI"],
            },
            {"slug": "padel", "title": "Padel Analyzer", "tagline": "YOLO.", "tags": ["CV"]},
            {"slug": "crash", "title": "Crash Detection", "tagline": "CNN.", "tags": ["CV"]},
        ],
        "experience": [
            {"company": "Acme", "summary": "Built APIs."},
            {"company": "Initech", "summary": "Data work."},
        ],
        "skills": [{"category": "Backend", "items": ["Python"]}],
    }


def test_followups_skip_what_was_just_asked_or_answered() -> None:
    from app.agent.followups import grounded_questions
    from app.rag.chunker import chunk_markdown
    from app.rag.content import MarkdownDoc

    doc = MarkdownDoc(
        "projects/ai-tradesman",
        "AI Tradesman",
        "## Questions\n### Q5. How did you reduce token usage? Give numbers.\nThree levers.\n"
        "### Q6. Why does Dexter call the REST API?\nOne source of rules.\n"
        "### Q7. Walk me through the architecture.\nThree services.",
        {"project": "ai-tradesman"},
    )
    chunks = chunk_markdown(doc)
    # The project is recognised from "Dexter" alone; the near-duplicate Q5 is skipped, trailing
    # orders are dropped, and the project is named only when the question doesn't name it.
    items = grounded_questions(_profile(), chunks, [], ["How did Dexter reduce token usage?"])
    assert items == [
        "Why does Dexter call the REST API?",
        "AI Tradesman — Walk me through the architecture.",
    ]
    # A question about skills never gets a skills chip back, even without a citation.
    assert "Which technical skills do you use?" not in grounded_questions(
        _profile(), chunks, [], ["what skills do you have"]
    )


def test_followups_stay_on_topic_without_a_guide() -> None:
    from app.agent.followups import grounded_questions

    # A project with no guide: its stack was cited, so suggest a project sharing its tag.
    items = grounded_questions(_profile(), [], ["profile#project-padel"], ["what is padel"])
    assert items[0] == "What does Crash Detection do?"
    assert not any("Acme" in i or "Padel" in i for i in items)
    # After one job, the other job comes first.
    items = grounded_questions(_profile(), [], ["profile#exp-Acme"], ["your experience"])
    assert items[0] == "What did you work on at Initech?"
