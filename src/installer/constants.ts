export const SENTINEL = "CODEX_ENHANCER_LOADER_V1";
export const PATCH_VERSION = "0.4.3";
export const LINK_NAME = ".codex-enhancer-link.json";
export const APP_ID = "codex-enh-poc";
export { officialApp as IN_PLACE_APP } from "./official-rpm.js";
export const IN_PLACE_ROOT = "/var/lib/codex-enhancer";
export const IN_PLACE_ARCHIVE = "resources/app.asar";
export const IN_PLACE_RECEIPT = "installation.json";
export const RPM_50957_ASAR_SHA256 =
    "641776c60cdda9c8a1048cfb0a775137e8d1fba1fbb3e7cf2f372ad3c011cde0";
export const RPM_101703_ASAR_SHA256 =
    "67489768ae60c6361bd2b22be96fe3769fb33929fbe41064feee71cfd8db67d9";
export const RPM_41126_ASAR_SHA256 =
    "eebe8baf9d750383e3f63cb44c59d24ff4f6fa0858975301830e1bc887466078";

function startupLoader(source: string): string {
    return `/*${SENTINEL}*/;try{${source}}catch(e){console.error("${SENTINEL}",e)}\n`;
}

export function inPlaceLoader(): string {
    return startupLoader(
        `require("${IN_PLACE_ROOT}/control/dist/installer/in-place-bootstrap.js").startInPlace()`,
    );
}

export function loaderStub(): string {
    return startupLoader(
        `const fs=require("fs"),path=require("path"),linkPath=path.join(process.resourcesPath,process.platform==="darwin"?"":"..","${LINK_NAME}");` +
            `if(fs.existsSync(linkPath)){const link=JSON.parse(fs.readFileSync(linkPath,"utf8"));` +
            `const home=path.resolve(String(link.home||""));const runtime=path.resolve(String(link.runtime||""));` +
            `if(home){const store=path.join(home,"state","releases"),pointer=path.join(store,"active.json");` +
            `const id=fs.existsSync(pointer)?JSON.parse(fs.readFileSync(pointer,"utf8")).current:null;` +
            `const selected=typeof id==="string"&&/^[a-f0-9]{64}$/.test(id)?path.join(store,id,"dist","runtime","main.js"):runtime;` +
            `if(selected.startsWith(home+path.sep)&&fs.existsSync(selected))require(selected)}}`,
    );
}
