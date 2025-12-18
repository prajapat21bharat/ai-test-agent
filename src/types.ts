/**
 * WebSocket message types
 */

// Incoming messages
export interface MessageIn {
  type: 'message' | 'cancel' | 'confirm_action';
  id?: string;
  text?: string;
  suggestionId?: string;
}

// Outgoing messages
export interface StreamMessage {
  type: 'stream';
  delta: string;
}

export interface StreamEndMessage {
  type: 'stream_end';
  reason: 'done' | 'cancelled';
}

export interface ResponseMessage {
  type: 'response';
  text: string;
  citations: Array<{ file: string; snippet: string }>;
}

export interface ActionSuggestionMessage {
  type: 'action_suggestion';
  suggestionId: string;
  action: 'schedule_callback' | 'send_sms' | 'create_ticket';
  payload: Record<string, any>;
}

export interface ActionExecutedMessage {
  type: 'action_executed';
  suggestionId: string;
  result: { success: boolean; message?: string; ignored?: boolean };
}

export type MessageOut =
  | StreamMessage
  | StreamEndMessage
  | ResponseMessage
  | ActionSuggestionMessage
  | ActionExecutedMessage;

