module.exports = function observeNativeSubmit(action) {
    const events = [];
    function onAction(event) {
        if (event.type === "keydown" && event.key !== "Enter") return;
        if (event.type === "click" && !event.target.closest('button[aria-label="Send"]')) return;
        events.push({ type: event.type, trusted: event.isTrusted });
    }
    if (action === "start") {
        window.readNativeSubmitEvents = () => {
            window.removeEventListener("keydown", onAction, true);
            window.removeEventListener("click", onAction, true);
            delete window.readNativeSubmitEvents;
            return events;
        };
        window.addEventListener("keydown", onAction, true);
        window.addEventListener("click", onAction, true);
    } else return window.readNativeSubmitEvents();
};
