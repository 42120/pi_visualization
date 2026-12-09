import {fauxProvider, fauxAssistantMessage, fauxToolCall} from '@earendil-works/pi-ai';
import {Type} from 'typebox';
import type {ExtensionAPI} from '@earendil-works/pi-coding-agent';

// A real Pi provider/extension running entirely in process. No credentials or network.
export default function offlineExtension(pi: ExtensionAPI) {
  const faux = fauxProvider({provider: 'webui-test', api: 'webui-test-api', tokensPerSecond: 80, tokenSize: {min: 3, max: 3}});
  const respond = (context: any) => {
    const last = context.messages.at(-1);
    const text = typeof last?.content === 'string' ? last.content : last?.content?.map((b: any) => b.text ?? '').join(' ') ?? '';
    if (last?.role === 'user' && text.includes('use test tool')) return fauxAssistantMessage(fauxToolCall('webui_echo', {text: 'Native tool result'}), {stopReason: 'toolUse'});
    if (last?.role === 'toolResult') return fauxAssistantMessage('The native tool completed. Its result is preserved in this Pi session.');
    return fauxAssistantMessage(text === 'report cwd' ? 'Worker cwd: ' + process.cwd() : text.includes('long response') ? 'Streaming native response. '.repeat(80) : 'Native SDK response: ' + text);
  };
  faux.setResponses(Array.from({length: 200}, () => respond));
  pi.registerProvider(faux.provider.id, {api: faux.api, baseUrl: faux.getModel().baseUrl, apiKey: 'offline-test-only', models: faux.models, streamSimple: faux.provider.streamSimple});
  pi.on('session_start', async (_event, ctx) => {
    await pi.setModel(ctx.modelRegistry.find('webui-test', faux.getModel().id)!);
    ctx.ui.setStatus('offline', 'Offline verification provider');
    ctx.ui.setWidget('verification', ['Native extension loaded', 'No external provider requests']);
  });
  pi.registerTool({
    name: 'webui_echo', label: 'WebUI echo', description: 'Echo after a native extension confirmation',
    parameters: Type.Object({text: Type.String()}),
    async execute(_id, params, _signal, _update, ctx) {
      const accepted = await ctx.ui.confirm('Allow native test tool?', params.text, {timeout: 20000});
      return {content: [{type: 'text', text: accepted ? params.text : 'Declined by user'}], details: {accepted}};
    },
  });
  pi.registerCommand('webui-dialogs', {
    description: 'Verify native select, input, editor, and custom history',
    async handler(_args, ctx) {
      const selection = await ctx.ui.select('Select a native option', ['First', 'Second']);
      const name = await ctx.ui.input('Enter native input', 'Example');
      const body = await ctx.ui.editor('Edit native text', 'Prefilled');
      pi.sendMessage({customType: 'webui-verification', content: JSON.stringify({selection, name, body}), display: true});
    },
  });
  pi.registerCommand('webui-custom', {
    description: 'Verify extension component widgets, editor buffer, and interactive custom overlays',
    async handler(_args, ctx) {
      ctx.ui.setEditorText('seed');
      ctx.ui.pasteToEditor('+more');
      ctx.ui.setWidget('dynamic-factory', (_tui, _theme) => ({
        render: width => [`Factory widget (${width})`, `Editor: ${ctx.ui.getEditorText()}`],
        invalidate: () => {},
      }));
      const result = await ctx.ui.custom<string | undefined>((tui, _theme, keybindings, done) => {
        let index = 0;
        return {
          render: () => [`Custom overlay body`, `Selected: ${index}`],
          handleInput: data => {
            if (keybindings.matches(data, 'tui.select.down')) {
              index += 1;
              tui.requestRender();
              return;
            }
            if (keybindings.matches(data, 'tui.select.confirm')) {
              done(`picked:${index}`);
              return;
            }
            if (keybindings.matches(data, 'tui.select.cancel')) {
              done('closed-by-key');
            }
          },
          invalidate: () => {},
        };
      }, {overlay: true});
      ctx.ui.setStatus('custom-done', String(result ?? 'none'));
    },
  });
}
