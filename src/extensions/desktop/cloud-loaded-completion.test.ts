import assert from "node:assert/strict";
import { test } from "node:test";
import { readLoadedCloudCompletion } from "./cloud-loaded-completion.js";
import { isThreadId } from "./identity.js";

test("loaded App messages confirm only the same conversation's finished visible reply", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    assert(isThreadId(id));
    const prompt = "00000000-0000-4000-8000-000000000002";
    const atoms = {
        jS: { value: id as string },
        H: { value: false },
        iU: { value: null as string | null },
        Od: { value: "reply" },
        Jv: {
            value: {
                prompt: { parent: null, message: { id: prompt, author: { role: "user" } } },
                reply: {
                    parent: "prompt",
                    message: {
                        id: "reply",
                        author: { role: "assistant" },
                        status: "finished_successfully",
                        end_turn: true,
                        content: { parts: ["Answer"] },
                        update_time: 20,
                    },
                },
            },
        },
    };
    const scope = {
        get<T>(atom: { value: T }, key?: string) {
            assert.equal(key, id);
            return atom.value;
        },
        set: undefined,
    };
    const read = (turnId = prompt) => readLoadedCloudCompletion(scope, atoms, id, turnId);
    assert.equal(read()?.phase?.state, "review");
    assert.equal(read()?.replyAt, 20);
    assert.equal(read("another-turn"), null);
    atoms.iU.value = prompt;
    assert.equal(read(), null);
    atoms.iU.value = null;
    atoms.H.value = true;
    assert.equal(read(), null);
    atoms.H.value = false;
    atoms.Od.value = "prompt";
    assert.equal(read(), null);
    atoms.Od.value = "reply";
    atoms.jS.value = "another-conversation";
    assert.equal(read(), null);
});
