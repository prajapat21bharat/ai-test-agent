/**
 * Action execution system
 */

import { ActionExecutedMessage } from './types.js';

export type ActionType = 'schedule_callback' | 'send_sms' | 'create_ticket';

export interface ActionPayload {
  [key: string]: any;
}

/**
 * Execute an action
 */
export async function executeAction(
  action: ActionType,
  payload: ActionPayload
): Promise<{ success: boolean; message: string }> {
  // Simulate action execution
  await new Promise(resolve => setTimeout(resolve, 100));

  switch (action) {
    case 'schedule_callback':
      return {
        success: true,
        message: `Callback scheduled for ${payload.time || 'next available slot'}`,
      };

    case 'send_sms':
      return {
        success: true,
        message: `SMS sent to ${payload.phone || 'registered number'}`,
      };

    case 'create_ticket':
      const ticketId = `TKT-${Date.now()}`;
      return {
        success: true,
        message: `Ticket ${ticketId} created successfully`,
      };

    default:
      return {
        success: false,
        message: 'Unknown action type',
      };
  }
}

/**
 * Detect action triggers from user text
 */
export function detectActionTrigger(text: string): {
  action: ActionType;
  payload: ActionPayload;
} | null {
  const lowerText = text.toLowerCase();

  if (lowerText.includes('call me') || lowerText.includes('call back')) {
    return {
      action: 'schedule_callback',
      payload: { time: 'next available' },
    };
  }

  if (lowerText.includes('send sms') || lowerText.includes('sms')) {
    return {
      action: 'send_sms',
      payload: { phone: 'registered' },
    };
  }

  if (lowerText.includes('create issue') || lowerText.includes('open ticket')) {
    return {
      action: 'create_ticket',
      payload: { subject: 'User request' },
    };
  }

  return null;
}

