import { mark, model, modelSeen } from "./native-composer-cdp.mjs";
import { ordinarySend } from "./native-composer-lifecycle.mjs";
import { first } from "./native-composer-ui.mjs";

try {
    if (process.env.COMPOSER_LIVE_SCENARIO !== "ordinary")
        throw new Error("Unsupported native composer scenario");
    await ordinarySend();
} catch (error) {
    mark("ordinary-diagnostic", {
        body: await first.evaluate("document.body.innerText"),
        calls: modelSeen.length,
    });
    throw error;
} finally {
    first.close();
    model.close();
}
