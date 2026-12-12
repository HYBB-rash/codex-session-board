import assert from "node:assert/strict";
import { call } from "./native-composer-ui.mjs";

export async function observeWindowRequests(scenario) {
    const installed = await call(async (scenario) => {
        const script = document.querySelector('script[type=module][src*="/assets/348410."]');
        const modules = (await import(script.src)).__webpack_require__;
        const scope = modules("iDH4").lv().scope;
        const original = modules("Dgwo");
        const client = original.V(scope, "local");
        const trace = { starts: [], turns: [] };
        window.todoRequestTrace = trace;
        const send = (...args) => client.sendRequest(...args);
        window.todoRead = send;
        async function delayPublication({ command, cwd }) {
            if (
                trace.destination ||
                command?.[3] !== "enhancer-ledger-publication" ||
                !/\/enhancer-todos-v1-[a-f0-9]+$/.test(cwd) ||
                !/^[a-f0-9-]+\.\d+\.json$/.test(command[6])
            )
                return;
            trace.destination = `${cwd}/${command[6]}`;
            await new Promise((resolve, reject) => {
                const timeout = setTimeout(() => reject(Error("test did not release save")), 8000);
                window.finishTodoWrite = () => {
                    clearTimeout(timeout);
                    resolve();
                };
            });
        }
        async function start(method, params, options) {
            if (scenario === "run-recovery" && !trace.unsent) {
                trace.unsent = true;
                throw Error("fixture stopped before thread creation");
            }
            const result = await send(method, params, options);
            const { model, serviceTier, approvalPolicy, thread } = result;
            trace.starts.push({
                params,
                model,
                serviceTier,
                approvalPolicy,
                id: thread.id,
                projectId: thread.projectId,
                cwd: thread.cwd,
            });
            return result;
        }
        async function turn(method, params, options) {
            const request = { params };
            trace.turns.push(request);
            const result = await send(method, params, options);
            request.turnId = result.turn?.id;
            if (scenario === "run-recovery") {
                trace.dropped = true;
                throw Error("fixture discarded successful turn receipt");
            }
            return result;
        }
        async function intercept(method, params, options) {
            if (scenario === "late" && method === "command/exec") await delayPublication(params);
            if (method === "thread/start") return start(method, params, options);
            if (method === "turn/start") return turn(method, params, options);
            return send(method, params, options);
        }
        const observed = new Proxy(
            {},
            { get: (_, name) => (name === "sendRequest" ? intercept : client[name]) },
        );
        function V(owner, id) {
            return owner === scope && id === "local" ? observed : original.V(owner, id);
        }
        modules.c.Dgwo.exports = { ...original, V };
        return modules("Dgwo").V(scope, "local") === observed;
    }, scenario);
    assert.equal(installed, true);
}
