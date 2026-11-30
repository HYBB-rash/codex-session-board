interface ConnectionSettingsPorts {
    request(path: "/api/ssh-setup", body: { action: "status" }): Promise<unknown>;
    locked(): boolean;
    available(): boolean;
    announce(message: string): void;
    load(): Promise<void>;
}

export function mountConnectionSettings(button: HTMLButtonElement, ports: ConnectionSettingsPorts) {
    let opening = false;
    button.onclick = async () => {
        if (opening || ports.locked() || !ports.available()) return;
        opening = true;
        try {
            const result = (await ports.request("/api/ssh-setup", { action: "status" })) as {
                state: string;
                message?: string;
            };
            if (result.state === "applied") ports.announce(result.message || "");
        } catch {
            return;
        } finally {
            opening = false;
            void ports.load();
        }
    };
    return () => {
        button.hidden = !ports.available();
    };
}
