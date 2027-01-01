// Installed by the marketplace under <agentDir>/claude-plugins/computer-use.
import computerUse from '../../npm/node_modules/@amaster.ai/pi-computer-use/dist/index.js';

export default function marketComputerUse(pi) {
  // The host issues a single-use ticket and activates the core tools for one prompt.
  // Do not expose the upstream standalone commands, which can activate groups directly.
  computerUse({
    ...pi,
    registerCommand() {},
    registerTool(tool) {
      pi.registerTool({
        ...tool,
        defaultActive: false,
        async execute(id, args, signal, update, ctx) {
          const hub = globalThis.piControlHub;
          const lease = hub?.cua?.current(ctx.sessionManager.getSessionId());
          if (!lease || lease.ticket !== hub.promptTicket.getStore())
            throw new Error('请从加号选择电脑控制并发送任务');
          return tool.execute(id, args, signal ? AbortSignal.any([signal, lease.signal]) : lease.signal, update, ctx);
        },
      });
    },
  });
}
