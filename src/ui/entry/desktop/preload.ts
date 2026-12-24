import { start } from "../../../runtime/preload.js";
import { useLanguage } from "../../language";
import { connectRecentResults, mountEnhancerBoard } from "./mount";
import { mountTaskSidebar } from "./tasks";

start(mountEnhancerBoard, mountTaskSidebar, connectRecentResults, (signal) =>
    useLanguage("desktop", signal),
);
