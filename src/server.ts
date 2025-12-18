/**
 * WebSocket server with grounding, actions, and streaming
 */

import { WebSocketServer, WebSocket } from 'ws';
import { MockLLM } from './mock_llm.js';
import { retrieve, rewriteQuery } from './retrieval.js';
import { groundResponse } from './grounding.js';
import { detectActionTrigger, executeAction } from './actions.js';
import {
  MessageIn,
  MessageOut,
  StreamMessage,
  StreamEndMessage,
  ResponseMessage,
  ActionSuggestionMessage,
  ActionExecutedMessage,
} from './types.js';

interface ActiveRequest {
  id: string;
  cancelled: boolean;
  suggestionId?: string;
}

interface PendingAction {
  suggestionId: string;
  action: string;
  payload: Record<string, any>;
  timestamp: number;
  executed?: boolean;
}

class ChatBotServer {
  private wss: WebSocketServer;
  private llm: MockLLM;
  private activeRequests: Map<string, ActiveRequest> = new Map();
  private pendingActions: Map<string, PendingAction> = new Map();
  private readonly ACTION_TIMEOUT = 30000; // 30 seconds

  constructor(port: number = 8787) {
    this.wss = new WebSocketServer({ port });
    this.llm = new MockLLM({ includeHallucinations: false }); // Set to true for testing
    this.setupServer();
  }

  private setupServer() {
    this.wss.on('connection', (ws: WebSocket) => {
      console.log('Client connected');

      ws.on('message', async (data: Buffer) => {
        try {
          const message: MessageIn = JSON.parse(data.toString());
          await this.handleMessage(ws, message);
        } catch (error) {
          console.error('Error handling message:', error);
          ws.send(JSON.stringify({ type: 'error', message: 'Invalid message format' }));
        }
      });

      ws.on('close', () => {
        console.log('Client disconnected');
        // Clean up active requests for this connection
        for (const [id, req] of this.activeRequests.entries()) {
          if (req.id === id) {
            this.activeRequests.delete(id);
          }
        }
      });
    });

    console.log(`WebSocket server listening on ws://localhost:${this.wss.options.port}`);
  }

  private async handleMessage(ws: WebSocket, message: MessageIn) {
    switch (message.type) {
      case 'message':
        if (!message.id || !message.text) {
          ws.send(JSON.stringify({ type: 'error', message: 'Missing id or text' }));
          return;
        }
        await this.handleUserMessage(ws, message.id, message.text);
        break;

      case 'cancel':
        this.handleCancel(ws);
        break;

      case 'confirm_action':
        if (!message.suggestionId) {
          ws.send(JSON.stringify({ type: 'error', message: 'Missing suggestionId' }));
          return;
        }
        await this.handleConfirmAction(ws, message.suggestionId);
        break;

      default:
        ws.send(JSON.stringify({ type: 'error', message: 'Unknown message type' }));
    }
  }

  private async handleUserMessage(ws: WebSocket, messageId: string, text: string) {
    // Initialize request tracking
    const request: ActiveRequest = {
      id: messageId,
      cancelled: false,
    };
    this.activeRequests.set(messageId, request);

    try {
      // Check for action triggers first - these don't need knowledge base retrieval
      const actionTrigger = detectActionTrigger(text);
      
      // INNOVATION 1: Retrieve-first approach
      // Don't start streaming until retrieval is complete
      const rewrittenQuery = rewriteQuery(text);
      const citations = retrieve(rewrittenQuery, { topK: 5, minScore: 1 });

      // Fail-closed: if no sources found or query has no meaningful keywords
      // BUT skip this check if it's an action trigger (actions don't need KB support)
      if (!actionTrigger && (citations.length === 0 || !rewrittenQuery || rewrittenQuery.trim().length === 0)) {
        const response: ResponseMessage = {
          type: 'response',
          text: 'I find no support in the knowledge base.',
          citations: [],
        };
        ws.send(JSON.stringify(response));
        this.activeRequests.delete(messageId);
        return;
      }

      // INNOVATION 2: Evidence budget - prompt LLM with context
      // For action triggers, we can skip evidence context or use minimal context
      let evidenceContext = '';
      if (citations.length > 0) {
        evidenceContext = citations
          .map(c => `From ${c.file}:\n${c.snippet}`)
          .join('\n\n');
      }

      const enhancedPrompt = actionTrigger 
        ? `User question: ${text}\n\nThis is a request for an action. Respond appropriately.`
        : `User question: ${text}\n\nUse ONLY facts from the following snippets. If information is missing, ask a clarifying question.\n\n${evidenceContext}`;

      // Stream response
      let fullResponse = '';
      await this.llm.streamResponse(
        enhancedPrompt,
        (token: string) => {
          if (request.cancelled) return;
          const streamMsg: StreamMessage = {
            type: 'stream',
            delta: token,
          };
          ws.send(JSON.stringify(streamMsg));
          fullResponse += token;
        },
        () => {
          // Streaming complete
        },
        () => request.cancelled
      );

      if (request.cancelled) {
        const endMsg: StreamEndMessage = {
          type: 'stream_end',
          reason: 'cancelled',
        };
        ws.send(JSON.stringify(endMsg));
        this.activeRequests.delete(messageId);
        return;
      }

      // INNOVATION 3: Verifier pass - check response against citations
      // Skip grounding check for action triggers (they don't need number verification)
      let groundingResult;
      if (actionTrigger) {
        // For action triggers, create a dummy valid result
        groundingResult = { isValid: true, citations: [] };
      } else {
        groundingResult = groundResponse(fullResponse, citations);

        if (!groundingResult.isValid) {
          // Fail-closed: unverified numbers
          const response: ResponseMessage = {
            type: 'response',
            text: "I can't verify that.",
            citations: citations, // Show top hits without the problematic number
          };
          ws.send(JSON.stringify(response));
          this.activeRequests.delete(messageId);
          return;
        }
      }

      // Send final response with citations
      const response: ResponseMessage = {
        type: 'response',
        text: fullResponse,
        citations: groundingResult.citations,
      };
      ws.send(JSON.stringify(response));

      // Check for action triggers (we already detected it earlier)
      if (actionTrigger) {
        const suggestionId = `action-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
        request.suggestionId = suggestionId;

        const actionMsg: ActionSuggestionMessage = {
          type: 'action_suggestion',
          suggestionId,
          action: actionTrigger.action,
          payload: actionTrigger.payload,
        };
        ws.send(JSON.stringify(actionMsg));

        // Store pending action
        this.pendingActions.set(suggestionId, {
          suggestionId,
          action: actionTrigger.action,
          payload: actionTrigger.payload,
          timestamp: Date.now(),
        });
      }

      // Send stream_end
      const endMsg: StreamEndMessage = {
        type: 'stream_end',
        reason: 'done',
      };
      ws.send(JSON.stringify(endMsg));

      this.activeRequests.delete(messageId);
    } catch (error) {
      console.error('Error processing message:', error);
      this.activeRequests.delete(messageId);
    }
  }

  private handleCancel(ws: WebSocket) {
    // Cancel all active requests for this connection
    for (const [id, request] of this.activeRequests.entries()) {
      request.cancelled = true;
    }

    const endMsg: StreamEndMessage = {
      type: 'stream_end',
      reason: 'cancelled',
    };
    ws.send(JSON.stringify(endMsg));
  }

  private async handleConfirmAction(ws: WebSocket, suggestionId: string) {
    const pendingAction = this.pendingActions.get(suggestionId);

    if (!pendingAction) {
      // Action not found or already executed and cleaned up
      const executedMsg: ActionExecutedMessage = {
        type: 'action_executed',
        suggestionId,
        result: { success: false, message: 'Action not found' },
      };
      ws.send(JSON.stringify(executedMsg));
      return;
    }

    // Check idempotency: same suggestionId within 30 seconds and already executed
    const timeSinceCreation = Date.now() - pendingAction.timestamp;
    if (pendingAction.executed && timeSinceCreation < this.ACTION_TIMEOUT) {
      // Duplicate request - ignore
      const executedMsg: ActionExecutedMessage = {
        type: 'action_executed',
        suggestionId,
        result: { success: false, ignored: true },
      };
      ws.send(JSON.stringify(executedMsg));
      return;
    }

    // Mark as executed before processing (for idempotency)
    pendingAction.executed = true;

    // Execute action
    const result = await executeAction(
      pendingAction.action as any,
      pendingAction.payload
    );

    const executedMsg: ActionExecutedMessage = {
      type: 'action_executed',
      suggestionId,
      result: {
        success: result.success,
        message: result.message,
      },
    };
    ws.send(JSON.stringify(executedMsg));

    // Clean up after timeout
    setTimeout(() => {
      this.pendingActions.delete(suggestionId);
    }, this.ACTION_TIMEOUT);
  }
}

// Start server
const server = new ChatBotServer(8787);

