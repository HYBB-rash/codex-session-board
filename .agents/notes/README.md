# Agent Notes

English | [中文](README.zh.md)

## When to write one

Record durable rationale, consequential alternatives, and open proposals that will guide a later change. Current behavior belongs to code and its owning [documentation](../../docs/AGENTS.md). Search existing notes for the decision and alternatives before adding a new one.

## Classification and format

Use `{lifecycle}/{class}/YYYY-MM-DD-topic.md` with the date first proposed. Active lifecycles are `proposed`, `implemented`, and `rejected`. Classes are `feature`, `bug-fix`, `simplification`, `architecture`, `process`, and `testing`. The directory tree is the index.

Start with `# Agent Note: <title>`, a blank line, and a line with `Status: proposed`, `Status: implemented`, or `Status: rejected — <reason>`. After a blank line and the language switcher, start the body with `## Problem`. Proposals follow with `## Proposal`, `## Alternatives considered`, `## Acceptance criteria`, and `## Risks`. Implemented notes follow with `## Decision`, `## Alternatives considered`, and `## Consequences`. Rejected notes keep the proposal body. Translate the section headings in Chinese and keep the title prefix and status grammar.

## Maintenance

Update implemented notes to match the code while keeping the decision rationale. Cross-link partially superseded notes. When a replacement absorbs an old note, carry forward its unique reasoning, alternatives, consequences, and verification gaps before removing it and repairing incoming links. Use the [archive workflow](../skills/archive-agent-notes/SKILL.md) when classifying retired records.
