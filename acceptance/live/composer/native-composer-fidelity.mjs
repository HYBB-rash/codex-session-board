import { mark, model, modelSeen } from "./native-composer-cdp.mjs";
import { ordinarySend } from "./native-composer-run.mjs";
import { first } from "./native-composer-ui.mjs";

try {
    await ordinarySend(process.env.COMPOSER_LIVE_SCENARIO);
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
