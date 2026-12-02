import { start } from "../../../runtime/preload.js";
import { connectRecentResults, mountEnhancerBoard } from "./mount";
import { mountTaskSidebar } from "./tasks";

start(mountEnhancerBoard, mountTaskSidebar, connectRecentResults);
