export const fedora51550 = {
    iDH4: "qVVw",
    l00C: "RwRR",
    Dgwo: "tR6j",
    PhR6: "pbGb",
    Biv6: "qFGj",
    bFv1: "xSXo",
    Ioto: "lYCk",
    SPnB: "tIwb",
    qKlE: "U4R8",
    Y0tG: "zi5V",
    nu0B: "iFYo",
    X6Vn: "KQ0l",
    PupU: "YXs3",
    H4Rl: "afak",
    ay73: "jjHV",
    pasN: "Kvdf",
    qixt: "LqAV",
    q3HK: "AAfX",
    ndjw: "wEbs",
    V3rO: "warl",
    TL6G: "iQ1J",
    jFzS: "X0AO",
    kx7U: "bHDy",
    LATD: "Fz5E",
    ds4y: "LRsl",
    Kktf: "mnex",
    fwnP: "ICEI",
    p0Ph: "XO2S",
    PFzG: "aSxu",
    aFoA: "M8ny",
    CTBG: "Zhfg",
    jAnS: "rzaG",
    QmkR: "DFdm",
    eKlv: "e9bx",
    sfmI: "C4WD",
    OFP1: "OwuU",
} as const;

export interface FedoraWindowApi {
    readonly ids: Readonly<Partial<Record<keyof typeof fedora51550, string>>>;
    readonly countedSchedules: boolean;
    readonly dictation?: { recorder: string; capability: string; services: string };
}

export const fedoraWindowApis = new Map<string, FedoraWindowApi>([
    ["26.1212.42035", { ids: {}, countedSchedules: false }],
    [
        "26.1215.41732",
        {
            ids: { Y0tG: "wS3P" },
            countedSchedules: false,
            dictation: { recorder: "k7mz", capability: "ChYf", services: "GaA7" },
        },
    ],
    ["26.1218.51550", { ids: fedora51550, countedSchedules: true }],
]);
