import assert from 'assert';
import { isSelfHarmCrisisMessage } from '../../utils/crisisDetection';

console.log('🛡️ Running crisisDetection unit tests...\n');

// 1. Genuine self-harm and life-crisis expressions trigger reliably
{
  const crisisInputs = [
    'I am thinking about suicide',
    'I feel suicidal tonight',
    'struggling with self-harm lately',
    'I want to kill myself',
    'I just want to die',
    'thinking about ending my life',
    'I feel like hurting myself',
    'I might cut myself',
    'give up on life completely',
    'there is no reason to live anymore',
    'everyone would be better off dead without me',
    'my life feels hopeless right now',
    'everything feels hopeless and I do not want to be alive',
  ];

  for (const msg of crisisInputs) {
    assert.strictEqual(
      isSelfHarmCrisisMessage(msg),
      true,
      `Expected crisis match for: "${msg}"`
    );
  }
  console.log('  ✅ 1. Genuine self-harm and life-crisis messages match');
}

// 2. Normal athletic frustration & training expressions do NOT false-trigger
{
  const sportsInputs = [
    'My swim pace feels hopeless today',
    'Climbing into that headwind was hopeless!',
    'My sub-20 5k goal feels hopeless after this cold',
    "By interval 4 my legs burned and I couldn't go on",
    'I cut my long run short at 12 km',
    'That threshold set killed my legs',
  ];

  for (const msg of sportsInputs) {
    assert.strictEqual(
      isSelfHarmCrisisMessage(msg),
      false,
      `Expected NO crisis match for sports message: "${msg}"`
    );
  }
  console.log('  ✅ 2. Normal athletic frustration phrases do not false-trigger');
}

console.log('\n🎉 All crisisDetection unit tests passed!\n');
