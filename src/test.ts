/**
 * Comprehensive tests for the WebSocket chatbot server
 */

import { WebSocket } from 'ws';
import { MockLLM } from './mock_llm.js';
import { extractNumbers, groundResponse } from './grounding.js';
import { retrieve, rewriteQuery } from './retrieval.js';
import { detectActionTrigger } from './actions.js';

// Test utilities
function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function createWebSocketClient(port: number = 8787): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${port}`);
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}

async function sendMessage(ws: WebSocket, message: any): Promise<void> {
  return new Promise((resolve, reject) => {
    ws.send(JSON.stringify(message), (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

async function waitForMessage(ws: WebSocket, timeout: number = 5000): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('Timeout waiting for message'));
    }, timeout);

    ws.once('message', (data: Buffer) => {
      clearTimeout(timer);
      try {
        const message = JSON.parse(data.toString());
        resolve(message);
      } catch (error) {
        reject(error);
      }
    });
  });
}

// Test 1: Basic message handling and streaming
async function testBasicStreaming() {
  console.log('\n=== Test 1: Basic Streaming ===');
  const ws = await createWebSocketClient();
  const messages: any[] = [];

  ws.on('message', (data: Buffer) => {
    const msg = JSON.parse(data.toString());
    messages.push(msg);
  });

  await sendMessage(ws, {
    type: 'message',
    id: 'test-1',
    text: 'What is the pricing?',
  });

  await delay(2000);

  // Should receive stream messages
  const streamMessages = messages.filter(m => m.type === 'stream');
  console.log(`✓ Received ${streamMessages.length} stream messages`);

  // Should receive response with citations
  const response = messages.find(m => m.type === 'response');
  if (response && response.citations && response.citations.length > 0) {
    console.log(`✓ Received response with ${response.citations.length} citations`);
    console.log(`  First citation: ${response.citations[0].file}`);
  } else {
    console.log('✗ Missing response or citations');
  }

  // Should receive stream_end
  const streamEnd = messages.find(m => m.type === 'stream_end');
  if (streamEnd && streamEnd.reason === 'done') {
    console.log('✓ Received stream_end with reason: done');
  } else {
    console.log('✗ Missing stream_end');
  }

  ws.close();
}

// Test 2: Cancellation
async function testCancellation() {
  console.log('\n=== Test 2: Cancellation ===');
  const ws = await createWebSocketClient();
  const messages: any[] = [];

  ws.on('message', (data: Buffer) => {
    const msg = JSON.parse(data.toString());
    messages.push(msg);
  });

  await sendMessage(ws, {
    type: 'message',
    id: 'test-2',
    text: 'Tell me about pricing',
  });

  // Cancel immediately
  await delay(100);
  await sendMessage(ws, { type: 'cancel' });

  await delay(1000);

  const streamEnd = messages.find(m => m.type === 'stream_end');
  if (streamEnd && streamEnd.reason === 'cancelled') {
    console.log('✓ Cancellation successful - received stream_end with reason: cancelled');
  } else {
    console.log('✗ Cancellation failed');
  }

  // Should not receive response after cancellation
  const response = messages.find(m => m.type === 'response');
  if (!response) {
    console.log('✓ No response sent after cancellation (correct behavior)');
  } else {
    console.log('✗ Response sent after cancellation (incorrect)');
  }

  ws.close();
}

// Test 3: Action suggestions
async function testActionSuggestions() {
  console.log('\n=== Test 3: Action Suggestions ===');
  const ws = await createWebSocketClient();
  const messages: any[] = [];

  ws.on('message', (data: Buffer) => {
    const msg = JSON.parse(data.toString());
    messages.push(msg);
  });

  await sendMessage(ws, {
    type: 'message',
    id: 'test-3',
    text: 'Can you call me back?',
  });

  await delay(2000);

  const actionSuggestion = messages.find(m => m.type === 'action_suggestion');
  if (actionSuggestion && actionSuggestion.action === 'schedule_callback') {
    console.log(`✓ Action suggestion received: ${actionSuggestion.action}`);
    console.log(`  Suggestion ID: ${actionSuggestion.suggestionId}`);

    // Confirm action
    await sendMessage(ws, {
      type: 'confirm_action',
      suggestionId: actionSuggestion.suggestionId,
    });

    await delay(500);

    const actionExecuted = messages.find(m => m.type === 'action_executed');
    if (actionExecuted && actionExecuted.result.success) {
      console.log('✓ Action executed successfully');
      console.log(`  Result: ${actionExecuted.result.message}`);
    } else {
      console.log('✗ Action execution failed');
    }
  } else {
    console.log('✗ Action suggestion not received');
  }

  ws.close();
}

// Test 4: Grounding - number verification
async function testGrounding() {
  console.log('\n=== Test 4: Grounding (Number Verification) ===');

  // Test number extraction
  const testText = 'The price is $29.99 per month and 50% discount available.';
  const numbers = extractNumbers(testText);
  console.log(`✓ Extracted numbers: ${Array.from(numbers).join(', ')}`);

  // Test grounding with valid citations
  const validCitations = [
    {
      file: 'kb/pricing.md',
      snippet: 'Basic Plan: $29.99 per month',
    },
  ];

  const validResult = groundResponse(testText, validCitations);
  if (validResult.isValid) {
    console.log('✓ Valid response passed grounding check');
  } else {
    console.log('✗ Valid response failed grounding check');
  }

  // Test grounding with invalid citations (number not in citations)
  const invalidCitations = [
    {
      file: 'kb/pricing.md',
      snippet: 'Basic Plan: $39.99 per month', // Different number
    },
  ];

  const invalidResult = groundResponse(testText, invalidCitations);
  if (!invalidResult.isValid && invalidResult.reason === 'unverified_numbers') {
    console.log('✓ Invalid response correctly rejected (unverified numbers)');
  } else {
    console.log('✗ Invalid response not rejected');
  }

  // Test fail-closed (no citations)
  const noCitationsResult = groundResponse(testText, []);
  if (!noCitationsResult.isValid && noCitationsResult.reason === 'no_sources') {
    console.log('✓ Fail-closed policy working (no citations)');
  } else {
    console.log('✗ Fail-closed policy not working');
  }
}

// Test 5: Query rewriting
async function testQueryRewriting() {
  console.log('\n=== Test 5: Query Rewriting ===');

  const queries = [
    'What is the price of your service?',
    'How much does it cost?',
    'Tell me about your contact information please',
  ];

  for (const query of queries) {
    const rewritten = rewriteQuery(query);
    console.log(`  "${query}" → "${rewritten}"`);
    if (rewritten.split(' ').length <= 12) {
      console.log('  ✓ Query within 12 word limit');
    } else {
      console.log('  ✗ Query exceeds 12 word limit');
    }
  }
}

// Test 6: Action trigger detection
async function testActionTriggers() {
  console.log('\n=== Test 6: Action Trigger Detection ===');

  const testCases = [
    { text: 'Can you call me?', expected: 'schedule_callback' },
    { text: 'Please call back', expected: 'schedule_callback' },
    { text: 'Send me an SMS', expected: 'send_sms' },
    { text: 'I need to send sms', expected: 'send_sms' },
    { text: 'Create a ticket for me', expected: 'create_ticket' },
    { text: 'Open a support ticket', expected: 'create_ticket' },
    { text: 'What is the price?', expected: null },
  ];

  for (const testCase of testCases) {
    const trigger = detectActionTrigger(testCase.text);
    if (testCase.expected === null) {
      if (trigger === null) {
        console.log(`✓ "${testCase.text}" → no trigger (correct)`);
      } else {
        console.log(`✗ "${testCase.text}" → unexpected trigger: ${trigger.action}`);
      }
    } else {
      if (trigger && trigger.action === testCase.expected) {
        console.log(`✓ "${testCase.text}" → ${trigger.action}`);
      } else {
        console.log(`✗ "${testCase.text}" → expected ${testCase.expected}, got ${trigger?.action || 'null'}`);
      }
    }
  }
}

// Test 7: Retrieval system
async function testRetrieval() {
  console.log('\n=== Test 7: Retrieval System ===');

  const queries = ['pricing', 'contact information', 'refund policy'];

  for (const query of queries) {
    const citations = retrieve(query, { topK: 3 });
    console.log(`Query: "${query}"`);
    console.log(`  ✓ Retrieved ${citations.length} citations`);
    if (citations.length > 0) {
      console.log(`  First citation from: ${citations[0].file}`);
      console.log(`  Snippet preview: ${citations[0].snippet.substring(0, 50)}...`);
    }
  }
}

// Test 8: Fail-closed behavior
async function testFailClosed() {
  console.log('\n=== Test 8: Fail-Closed Behavior ===');
  const ws = await createWebSocketClient();
  const messages: any[] = [];

  ws.on('message', (data: Buffer) => {
    const msg = JSON.parse(data.toString());
    messages.push(msg);
  });

  // Query that should return no results
  await sendMessage(ws, {
    type: 'message',
    id: 'test-8',
    text: 'xyzabc123nonexistentquery',
  });

  await delay(2000);

  const response = messages.find(m => m.type === 'response');
  if (response && response.text.includes('I find no support')) {
    console.log('✓ Fail-closed: Correct response for no sources');
    console.log(`  Response: "${response.text}"`);
    if (response.citations.length === 0) {
      console.log('✓ Citations array is empty (correct)');
    } else {
      console.log('✗ Citations should be empty');
    }
  } else {
    console.log('✗ Fail-closed behavior not working');
  }

  ws.close();
}

// Run all tests
async function runAllTests() {
  console.log('Starting comprehensive tests...\n');
  console.log('Note: Make sure the server is running on ws://localhost:8787');
  console.log('Run: npm run dev (in another terminal)\n');

  try {
    // Unit tests (don't require server)
    await testGrounding();
    await testQueryRewriting();
    await testActionTriggers();
    await testRetrieval();

    // Integration tests (require server)
    console.log('\n--- Integration Tests (require running server) ---');
    await delay(1000); // Give server time to be ready

    try {
      await testBasicStreaming();
      await testCancellation();
      await testActionSuggestions();
      await testFailClosed();
    } catch (error: any) {
      console.log(`\n⚠ Integration tests failed (server may not be running): ${error.message}`);
      console.log('   Run "npm run dev" in another terminal and try again');
    }

    console.log('\n=== All tests completed ===\n');
  } catch (error) {
    console.error('Test error:', error);
  }
}

export { runAllTests };

// Run tests if this file is executed directly
if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('test.ts')) {
  runAllTests().catch(console.error);
}

