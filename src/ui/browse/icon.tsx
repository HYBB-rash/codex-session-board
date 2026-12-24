const paths = {
    daily: "M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 3V6a2 2 0 0 1 2-2Z M8 9h8 M8 13h5",
    back: "M20 12H4m7-7-7 7 7 7",
    project: "M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z",
    manage: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z M10 3h4l.6 2.1 2.1 1.2 2.1-.5 2 3.4-1.5 1.6v2.4l1.5 1.6-2 3.4-2.1-.5-2.1 1.2L14 21h-4l-.6-2.1-2.1-1.2-2.1.5-2-3.4 1.5-1.6v-2.4L3.2 9.2l2-3.4 2.1.5 2.1-1.2Z",
    search: "M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Z M16 16l5 5",
    filter: "M3 6h18 M6 12h12 M10 18h4",
    view: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z M9 4v16 M15 4v16",
    archive: "M3 4h18v5H3z M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9 M10 13h4",
    refresh: "M20 10a8 8 0 1 0-1 6M20 4v6h-6",
    connection: "M8 15a5 5 0 1 1-.7-10A6.5 6.5 0 0 1 19 8a4 4 0 0 1 .5 7.8 M9 18l3 3 5-6",
    disconnected: "M3 3l18 18 M6.5 6.5a5.5 5.5 0 0 0 1 11H17 M10 4a7 7 0 0 1 9 5 4.5 4.5 0 0 1 2 7",
    recent: "M3 5v5h5 M3.5 10a9 9 0 1 1 1.5 7 M12 7v5l3 2",
    help: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Z M9.5 9a2.55 2.55 0 1 1 3.8 2.3c-1 .6-1.3 1-1.3 2 M12 16.5h.01",
    close: "M6 6l12 12 M18 6L6 18",
    confirm: "M4 12l5 5L20 6",
    wand: "M3 18l12-12 3 3L6 21z M12 9l3 3 M6 3v6 M3 6h6 M18 14v6 M15 17h6 M20 2v4 M18 4h4",
    more: "M5 12h.01 M12 12h.01 M19 12h.01",
};

export function BoardIcon({ name }: { name: "all" | keyof typeof paths }) {
    return (
        <svg
            width="17"
            height="17"
            viewBox="0 0 24 24"
            stroke-width={name === "more" ? 3.5 : 1.75}
            stroke="currentColor"
            stroke-linecap="round"
            stroke-linejoin="round"
            fill="none"
            aria-hidden="true">
            {name === "all" ? (
                <>
                    <rect x="3" y="3" width="7" height="7" rx="1.25" />
                    <rect x="14" y="3" width="7" height="7" rx="1.25" />
                    <rect x="3" y="14" width="7" height="7" rx="1.25" />
                    <rect x="14" y="14" width="7" height="7" rx="1.25" />
                </>
            ) : (
                <path d={paths[name]} />
            )}
        </svg>
    );
}
