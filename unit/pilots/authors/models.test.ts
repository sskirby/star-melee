// Asking a model over the network (pilots/authors/models.ts), of a made-up service.
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { astra, helium, opus } from '../authors.ts';
import { ask as askModel, Failed } from '../../../pilots/authors/models.ts';
import { forClaude } from '../../../pilots/workshop/tools.ts';

/** A service that answers each request with the next of these. */
async function serve(
  replies: {
    status?: number;
    events: unknown[];
    named?: boolean;
    /** Ends with this instead, and then the connection breaks. */
    hangsUp?: string;
  }[],
  what: (asked: { url: string; body: Record<string, unknown> }[]) => Promise<void>,
): Promise<void> {
  const asked: { url: string; body: Record<string, unknown> }[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request
      .on('data', (d: Buffer) => {
        body += d.toString();
      })
      .on('end', () => {
        asked.push({ url: request.url!, body: JSON.parse(body) as Record<string, unknown> });
        const { status = 200, events, named, hangsUp } = replies.shift()!;
        if (hangsUp === '') {
          request.socket.destroy();
          return;
        }
        response.writeHead(status, { 'content-type': status === 200 ? 'text/event-stream' : 'application/json' });
        // In pieces that end anywhere, as they come over a network.
        const all =
          status === 200
            ? events
                .map(
                  (e) =>
                    `${named ? `event: ${(e as { type: string }).type}\n` : ': busy\n'}data: ${JSON.stringify(e)}\n\n`,
                )
                .join('')
            : JSON.stringify(events[0]);
        for (let n = 0; n < all.length; n += 50) response.write(all.slice(n, n + 50));
        if (hangsUp) response.write(hangsUp, () => setTimeout(() => request.socket.destroy(), 20));
        else response.end();
      });
  });
  await new Promise<void>((go) => {
    server.listen(0, '127.0.0.1', go);
  });
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    real = globalThis.fetch;
  globalThis.fetch = (url, init) =>
    real(String(url instanceof Request ? url.url : url).replace(/^https:\/\/[^/]+/, at), init);
  const keys = { ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY };
  Object.assign(process.env, { ANTHROPIC_API_KEY: 'test', OPENROUTER_API_KEY: 'test' });
  try {
    await what(asked);
  } finally {
    globalThis.fetch = real;
    for (const [name, was] of Object.entries(keys))
      if (was === undefined) delete process.env[name];
      else process.env[name] = was;
    server.close();
  }
}

const hello = [{ role: 'user', content: 'Hello' }];

/** An answer in pieces, with thoughts, as OpenRouter sends one. */
const THOUGHTFUL = {
  events: [
    { choices: [{ delta: { reasoning_details: [{ type: 'reasoning.text', index: 0, text: 'Hm' }] } }] },
    {
      choices: [{ delta: { reasoning_details: [{ type: 'reasoning.text', index: 0, text: 'm.', signature: 'abc' }] } }],
    },
    { choices: [{ delta: { content: 'Hi ' } }] },
    { choices: [{ delta: { content: 'you' }, finish_reason: 'stop' }] },
    { choices: [], usage: { prompt_tokens: 10, completion_tokens: 20, cost: 0.5 } },
  ],
};

test("OpenRouter's answer is put together, thoughts and all", () =>
  serve([THOUGHTFUL], async () => {
    assert.deepEqual(await askModel(astra, hello), {
      text: 'Hi you',
      cut: null,
      written: 20,
      dollars: 0.5,
      message: {
        role: 'assistant',
        content: 'Hi you',
        reasoning_details: [{ type: 'reasoning.text', index: 0, text: 'Hmm.', signature: 'abc' }],
      },
    });
  }));

test('OpenRouter is asked for the model, with a limit on the price', () =>
  serve([THOUGHTFUL], async (asked) => {
    await askModel(astra, hello);
    const { model, provider, messages, reasoning, max_tokens } = asked[0].body;
    assert.deepEqual([model, messages, reasoning, max_tokens], [astra.model, hello, { effort: 'high' }, 128_000]);
    assert.ok((provider as { max_price: { completion: number } }).max_price.completion <= astra.price.written * 1.1);
  }));

test('an answer from OpenRouter that was cut off is said to be, and one with no cost named is priced by its tokens', () =>
  serve(
    [
      {
        events: [
          { choices: [{ delta: { content: 'Hi' }, finish_reason: 'length' }] },
          { usage: { prompt_tokens: 1000, completion_tokens: 1000 } },
        ],
      },
    ],
    async () => {
      const { cut, dollars } = await askModel(astra, hello);
      assert.deepEqual([cut, dollars], ['length', (astra.price.read + astra.price.written) / 1000]);
    },
  ));

test('an answer from OpenRouter that breaks off is charged', () =>
  serve([{ events: [{ choices: [{ delta: { content: 'Hi' } }] }] }], async () => {
    await assert.rejects(askModel(astra, hello), (e: Failed) => e.charged && /broke off/.test(e.message));
  }));

test('a question that OpenRouter turns down is not charged', () =>
  serve([{ status: 402, events: [{ error: { message: 'no credit' } }] }], async () => {
    await assert.rejects(askModel(astra, hello), (e: Failed) => !e.charged && /402: no credit/.test(e.message));
  }));

const claudeSays = (stop_reason: string, text: string) => ({
  named: true,
  events: [
    {
      type: 'message_start',
      message: {
        id: 'm',
        type: 'message',
        role: 'assistant',
        model: opus.model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: {
          input_tokens: 1000,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 10_000,
          output_tokens: 1,
        },
      },
    },
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'abc' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 1 },
    { type: 'message_delta', delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: 500 } },
    { type: 'message_stop' },
  ],
});

test("Claude's answer goes back with its thoughts", () =>
  serve([claudeSays('end_turn', 'Hi')], async () => {
    const { text, cut, message } = await askModel(opus, hello);
    assert.deepEqual([text, cut], ['Hi', null]);
    assert.deepEqual(
      (message as { content: { type: string; signature?: string }[] }).content.map((b) => [b.type, b.signature]),
      [
        ['thinking', 'abc'],
        ['text', undefined],
      ],
    );
  }));

test("what Claude's answer cost is worked out from what it read and wrote", () =>
  serve([claudeSays('end_turn', 'Hi')], async () => {
    const { dollars } = await askModel(opus, hello);
    assert.ok(Math.abs(dollars - (4000 + 2000 + 10_000) / 1e6) < 1e-12);
  }));

test('Claude is asked to think as hard as it sees fit, and to keep what it read for an hour', () =>
  serve([claudeSays('end_turn', 'Hi')], async (asked) => {
    await askModel(opus, hello);
    const { model, output_config, fallbacks, max_tokens, thinking, cache_control } = asked[0].body;
    assert.deepEqual(
      [model, output_config, fallbacks, max_tokens, thinking, cache_control],
      [opus.model, { effort: 'high' }, undefined, 128_000, { type: 'adaptive' }, { type: 'ephemeral', ttl: '1h' }],
    );
  }));

test('Claude can be given tools, and an answer that only uses one goes back', () =>
  serve(
    [
      {
        named: true,
        events: [
          ...claudeSays('tool_use', '').events.slice(0, -2),
          {
            type: 'content_block_start',
            index: 2,
            content_block: { type: 'tool_use', id: 't1', name: 'fly', input: {} },
          },
          { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"fights":4}' } },
          { type: 'content_block_stop', index: 2 },
          ...claudeSays('tool_use', '').events.slice(-2),
        ],
      },
    ],
    async (asked) => {
      const tools = forClaude(),
        { calls, length, message } = await askModel(opus, hello, [], { tools, effort: 'medium', most: 5000 });
      assert.deepEqual(
        [asked[0].body.tools, asked[0].body.output_config, asked[0].body.max_tokens],
        [tools, { effort: 'medium' }, 5000],
      );
      assert.deepEqual([calls, length], [[{ id: 't1', tool: 'fly', input: { fights: 4 } }], 11_500]);
      assert.deepEqual(
        (message as { content: { type: string }[] }).content.map((b) => b.type),
        ['thinking', 'tool_use'],
      );
    },
  ));

test('an answer that Claude refused does not go back', () =>
  serve([claudeSays('refusal', '')], async () => {
    const refused = await askModel(opus, hello);
    assert.deepEqual([refused.cut, refused.message], ['refused', null]);
  }));

test('a question that Claude turns down is not charged', () =>
  serve(
    [{ status: 400, events: [{ type: 'error', error: { type: 'invalid_request_error', message: 'no such model' } }] }],
    async () => {
      await assert.rejects(askModel(opus, hello), (e: Failed) => !e.charged && /no such model/.test(e.message));
    },
  ));

const quick = [1, 1],
  usage = { usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0.01 } },
  busy = { status: 503, events: [{ error: { message: 'busy' } }] };

const HI = { events: [{ choices: [{ delta: { content: 'Hi' }, finish_reason: 'stop' }] }, usage] };

test('a busy service is asked again, until it answers', () =>
  serve([busy, busy, HI], async (asked) => {
    assert.equal((await askModel(astra, hello, quick)).text, 'Hi');
    assert.equal(asked.length, 3);
  }));

test('a service that stays busy is given up on, and nothing is charged', () =>
  serve([busy, busy, busy], async (asked) => {
    await assert.rejects(askModel(astra, hello, quick), (e: Failed) => !e.charged && /503: busy/.test(e.message));
    assert.equal(asked.length, 3);
  }));

test('an answer that ends in an error is charged, and not asked for again', () =>
  serve(
    [
      {
        events: [
          { choices: [{ delta: { content: 'Hi' } }] },
          { error: { message: 'fell over' }, choices: [{ delta: {}, finish_reason: 'error' }] },
        ],
      },
    ],
    async (asked) => {
      await assert.rejects(askModel(astra, hello, quick), (e: Failed) => e.charged && /fell over/.test(e.message));
      assert.equal(asked.length, 1);
    },
  ));

test('an overloaded Claude is asked again', () =>
  serve(
    [
      { status: 529, events: [{ type: 'error', error: { type: 'overloaded_error', message: 'busy' } }] },
      claudeSays('end_turn', 'Hi'),
    ],
    async (asked) => {
      assert.equal((await askModel(opus, hello, quick)).text, 'Hi');
      assert.equal(asked.length, 2);
    },
  ));

test('a question that Claude took and then said nothing to is charged', () =>
  serve([{ events: [] }], async (asked) => {
    await assert.rejects(askModel(opus, hello, quick), (e: Failed) => e.charged);
    assert.equal(asked.length, 1);
  }));

for (const [who, contestant] of [
  ['Claude', opus],
  ['OpenRouter', astra],
] as const) {
  test(`a question to ${who} that is lost on its way there or back is counted, and not sent again`, () =>
    serve([{ events: [], hangsUp: '' }], async (asked) => {
      await assert.rejects(askModel(contestant, hello, quick), (e: Failed) => e.charged && !e.busy);
      assert.equal(asked.length, 1);
    }));
}

test('an answer is kept though the connection breaks after its end', () =>
  serve([{ ...HI, hangsUp: 'data: [DONE]\n\n' }], async (asked) => {
    assert.equal((await askModel(astra, hello, quick)).text, 'Hi');
    assert.equal(asked.length, 1);
  }));

test("a refusal through OpenRouter is one, encrypted thoughts stay apart, and an empty text isn't sent back", () =>
  serve(
    [
      {
        events: [
          { choices: [{ delta: { content: 'Hi', refusal: 'No.' } }] },
          { choices: [{ delta: {}, finish_reason: 'stop' }] },
          usage,
        ],
      },
      { events: [{ choices: [{ delta: { content: 'Hi' }, finish_reason: 'content_filter' }] }, usage] },
      {
        events: [
          {
            choices: [
              {
                delta: {
                  reasoning_details: [
                    { type: 'reasoning.encrypted', id: 'a', data: 'AA' },
                    { type: 'reasoning.encrypted', id: 'b', data: 'B' },
                  ],
                },
              },
            ],
          },
          {
            choices: [
              {
                delta: {
                  reasoning_details: [
                    { type: 'reasoning.encrypted', id: 'b', data: 'B' },
                    { type: 'reasoning.summary', index: 1, summary: 'I ' },
                  ],
                },
              },
            ],
          },
          {
            choices: [
              {
                delta: { content: 'Hi', reasoning_details: [{ type: 'reasoning.summary', index: 1, summary: 'see' }] },
                finish_reason: 'stop',
              },
            ],
          },
          usage,
        ],
      },
      { events: [{ choices: [{ delta: {}, finish_reason: 'length' }] }, usage] },
      claudeSays('max_tokens', ''),
    ],
    async () => {
      for (let n = 0; n < 2; n++) {
        const { cut, message } = await askModel(astra, hello);
        assert.deepEqual([cut, message], ['refused', null]);
      }
      const { message } = await askModel(astra, hello);
      assert.deepEqual((message as { reasoning_details: unknown }).reasoning_details, [
        { type: 'reasoning.encrypted', id: 'a', data: 'AA' },
        { type: 'reasoning.encrypted', id: 'b', data: 'BB' },
        { type: 'reasoning.summary', index: 1, summary: 'I see' },
      ]);
      assert.equal((await askModel(astra, hello)).message, null);
      const { cut, message: thoughts } = await askModel(opus, hello);
      assert.deepEqual([cut, thoughts], ['length', null]);
    },
  ));

const token = (data: string) => ({ type: 'reasoning.encrypted', id: 'gemini-continuation', index: 0, data });
const spent = (cost: number) => ({ usage: { prompt_tokens: 1, completion_tokens: 60_000, cost } });
const thought = (text: string) => ({
  choices: [{ delta: { reasoning_details: [{ type: 'reasoning.text', index: 0, text }] } }],
});
/** The end of a part of a Google model's answer, with what it takes to go on. */
const stops = (data: string, content = '', native_finish_reason = 'CONTINUATION') => ({
  choices: [{ delta: { content, reasoning_details: [token(data)] }, finish_reason: 'length', native_finish_reason }],
});
const ends = { choices: [{ delta: { content: ' you' }, finish_reason: 'stop' }] };

test('a Google model goes on where it stopped, as one answer', () =>
  serve(
    [
      {
        events: [
          thought('Hm.'),
          { choices: [{ delta: { reasoning_details: [token('early')] } }] },
          stops('late', 'Hi'),
          spent(1),
        ],
      },
      busy,
      { events: [thought('So.'), ends, spent(2)] },
    ],
    async (asked) => {
      assert.deepEqual(await askModel(helium, hello, quick), {
        text: 'Hi you',
        cut: null,
        written: 120_000,
        dollars: 3,
        message: {
          role: 'assistant',
          content: 'Hi you',
          reasoning_details: [
            { type: 'reasoning.text', index: 0, text: 'Hm.' },
            { type: 'reasoning.text', index: 1, text: 'So.' },
          ],
        },
      });
      assert.deepEqual(asked[2].body, {
        ...asked[0].body,
        messages: [...hello, { role: 'assistant', content: 'Hi', reasoning_details: [token('late')] }],
      });
    },
  ));

for (const [what, events, dollars, requests] of [
  [
    'two parts are all that a Google model gets',
    [
      [stops('a'), spent(1)],
      [stops('b', 'Hi'), spent(2)],
    ],
    3,
    2,
  ],
  [
    'a Google model gets one part if that was as long as an answer may be',
    [[stops('a', 'Hi', 'MAX_TOKENS'), spent(1)]],
    1,
    1,
  ],
] as const)
  test(what, () =>
    serve(
      events.map((part) => ({ events: [...part] })),
      async (asked) => {
        const { cut, ...answer } = await askModel(helium, hello, quick);
        assert.deepEqual([cut, answer.dollars, asked.length], ['length', dollars, requests]);
      },
    ),
  );

test('a Google model that is turned down as it goes on is charged for what it had written', () =>
  serve(
    [{ events: [stops('a'), spent(1)] }, { status: 402, events: [{ error: { message: 'no credit' } }] }],
    async (asked) => {
      await assert.rejects(
        askModel(helium, hello, quick),
        (e: Failed) => !e.charged && e.spent === 1 && /no credit/.test(e.message),
      );
      assert.equal(asked.length, 2);
    },
  ));

test("a part of a Google model's answer that breaks off is charged", () =>
  serve([{ events: [stops('a'), spent(1)] }, { events: [ends] }], async (asked) => {
    await assert.rejects(askModel(helium, hello, quick), (e: Failed) => e.charged && /broke off/.test(e.message));
    assert.equal(asked.length, 2);
  }));

// (It says how to go on along the way, too.)
test("a Google model's answer that is done is not gone on with", () =>
  serve(
    [{ events: [{ choices: [{ delta: { reasoning_details: [token('early')] } }] }, ends, spent(1)] }],
    async (asked) => {
      assert.deepEqual((await askModel(helium, hello, quick)).message, { role: 'assistant', content: ' you' });
      assert.equal(asked.length, 1);
    },
  ));

test('a question that never left costs nothing, and one that broke off on its way may have', async () => {
  const real = globalThis.fetch,
    was = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = 'test';
  try {
    for (const [code, charged] of [
      ['UND_ERR_CONNECT_TIMEOUT', false],
      ['ECONNRESET', true],
    ] as const) {
      globalThis.fetch = () =>
        Promise.reject(new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) }));
      await assert.rejects(askModel(astra, hello), (e: Failed) => e.charged === charged && e.message.includes(code));
    }
  } finally {
    globalThis.fetch = real;
    if (was === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = was;
  }
});
