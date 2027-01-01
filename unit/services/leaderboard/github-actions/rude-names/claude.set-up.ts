// A made-up Claude, for the tests of asking it about names.
import type Anthropic from '@anthropic-ai/sdk';
import type { Client } from '../../../../../services/leaderboard/github-actions/rude-names/judge.ts';

type Answer = { text?: string; stop?: string };
/** A client that answers with what `answer` makes of the name, or fails if that throws. */
export function client(answer: (name: string) => Answer): {
  client: Client;
  asked: Anthropic.MessageCreateParamsNonStreaming[];
} {
  const asked: Anthropic.MessageCreateParamsNonStreaming[] = [];
  return {
    asked,
    client: {
      messages: {
        create: async (request) => {
          asked.push(request);
          const { text = '{"why":"fine","rude":false}', stop = 'end_turn' } = answer(
            JSON.parse(/"(.*)"$/.exec(String(request.messages[0].content))![0]),
          );
          return {
            content: [
              { type: 'thinking', thinking: 'hm', signature: '' },
              { type: 'text', text, citations: null },
            ],
            stop_reason: stop,
            usage: { input_tokens: 5, output_tokens: 2 } as Anthropic.Usage,
          };
        },
      },
    },
  };
}
