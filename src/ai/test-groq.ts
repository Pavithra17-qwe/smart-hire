import dotenv from 'dotenv';

dotenv.config({ path: '.env' });

import Groq from 'groq-sdk';

async function main() {
  console.log('Testing Groq GPT-OSS 120B...');

  const client = new Groq({
    apiKey: process.env.GROQ_API_KEY,
  });

  const response = await client.chat.completions.create({
    model: 'openai/gpt-oss-120b',
    messages: [
      {
        role: 'user',
        content: 'Say hello in one short sentence.',
      },
    ],
  });

  console.log('SUCCESS:');
  console.log(response.choices[0]?.message?.content);
}

main().catch((error) => {
  console.error('FAILED:');
  console.error(error);
  process.exit(1);
});
