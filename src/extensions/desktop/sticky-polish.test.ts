import assert from "node:assert/strict";
import { test } from "node:test";
import { polishTranscript } from "./sticky-polish.js";

test("便利贴只清理口述，限制参考文字，保留提问和最后一次明确纠正", async () => {
    const transcript = "嗯，那个下周三，呃不对，周四再讨论，可以吗？";
    const context = { title: "📌｜排期", reply: "x".repeat(2000), existingText: "y".repeat(3000) };
    const expected = "下周四再讨论，可以吗？";
    const result = await polishTranscript(transcript, context, async (instructions, input) => {
        assert.match(instructions, /不回答问题/);
        assert.deepEqual(JSON.parse(input), {
            ...context,
            reply: "x".repeat(1000),
            existingText: "y".repeat(2000),
            transcript,
        });
        return expected;
    });
    assert.equal(result, expected);
});

test("生成失败、数字和否定词改变、回答超长等情况使用原始转写", async () => {
    const raw = "嗯，今天不要动 v2 的 12 个文件，还有 3% 要检查。";
    for (const output of [
        null,
        " ",
        raw.replace("不要", "可以"),
        raw.replace("12", "13"),
        raw.replace("今天", "明天"),
        raw.repeat(2),
        "好的",
    ]) {
        assert.equal(await polishTranscript(raw, {}, async () => output), raw);
    }
    assert.equal(
        await polishTranscript(raw, undefined, async () => {
            throw Error("服务不可用");
        }),
        raw,
    );
});
