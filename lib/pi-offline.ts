/**
 * Whether pi's `PI_OFFLINE` is set, for every network request pistudio makes on
 * its own (model catalog refresh, plugin update checks, the PiStudio update check).
 *
 * pi reads the variable more than one way: its CLI and package manager take
 * only `1`, `true` or `yes`, while the SDK's `ModelRuntime`, which runs inside
 * pistudio's process, takes any value, empty included, as "never touch the
 * network". pistudio follows the runtime, so no request of pistudio's goes out
 * while the SDK in the same process stays offline.
 */
export function isPiOffline(): boolean {
  return process.env.PI_OFFLINE !== undefined;
}
