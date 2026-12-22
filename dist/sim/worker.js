import { parentPort, workerData } from "node:worker_threads";
import { play } from "./vm.js";
try {
    parentPort?.postMessage({ report: play(workerData) });
}
catch (error) {
    parentPort?.postMessage({ error: error instanceof Error ? error.message : "The run stopped." });
}
