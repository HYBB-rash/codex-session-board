import assert from "node:assert/strict";
import { test } from "node:test";
import { recentCloudMessages } from "../cloud-activity.js";

function message(
    id: string,
    role: string,
    text: string,
    parent: string | null = null,
    fields: object = {},
) {
    return {
        id,
        parent,
        message: {
            id,
            author: { role },
            status: "finished_successfully",
            end_turn: true,
            content: { content_type: "text", parts: [text] },
            ...fields,
        },
    };
}

const detail = {
    current_node: "end",
    mapping: {
        root: message("root", "system", "private"),
        prompt: message("prompt", "user", "first", "root"),
        obsolete: message("obsolete", "assistant", "discarded branch", "prompt"),
        thought: message("thought", "assistant", "private", "prompt", { channel: "analysis" }),
        hidden: message("hidden", "assistant", "private", "thought", {
            metadata: { is_visually_hidden_from_conversation: true },
        }),
        tool: message("tool", "tool", "private", "hidden"),
        answer: message("answer", "assistant", "first answer", "tool"),
        next: message("next", "user", "second", "answer"),
        end: message("end", "assistant", "unused", "next", {
            content: {
                content_type: "multimodal_text",
                parts: ["current answer", { asset_pointer: "private" }],
            },
        }),
    },
};

test("recent Work messages use only visible user and final assistant text on the selected branch", () => {
    assert.deepEqual(recentCloudMessages(detail), [
        { role: "user", text: "first" },
        { role: "assistant", text: "first answer" },
        { role: "user", text: "second" },
        { role: "assistant", text: "current answer" },
    ]);
    for (const invalid of [
        { status: "in_progress" },
        { channel: "analysis" },
        { recipient: "python" },
        { end_turn: false },
        { metadata: { stopped_response: true } },
    ]) {
        const end = message("end", "assistant", "never expose", "next", invalid);
        assert.equal(
            recentCloudMessages({ ...detail, mapping: { ...detail.mapping, end } }).at(-1)?.text,
            "second",
        );
    }
});

test("cycles and broken branches do not produce a plausible prior result", () => {
    for (const parent of ["end", "missing"]) {
        const end = { ...detail.mapping.end, parent };
        assert.deepEqual(
            recentCloudMessages({ ...detail, mapping: { ...detail.mapping, end } }),
            [],
        );
    }
});
