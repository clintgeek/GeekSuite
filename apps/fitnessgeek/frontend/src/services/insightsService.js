/**
 * AI Insights Service
 *
 * Frontend service for AI-powered health insights.
 */

import { fitnessGeekService } from './fitnessGeekService.js';

const buildQuery = (params = {}) => {
  const searchParams = new URLSearchParams();
  if (params.start) searchParams.append('start', params.start);
  if (params.days) searchParams.append('days', params.days);
  const query = searchParams.toString();
  return query ? `?${query}` : '';
};

export const insightsService = {
  /**
   * Get AI-generated weekly nutrition report
   */
  async getWeeklyReport(options = {}) {
    const response = await fitnessGeekService.get(`/insights/weekly-report${buildQuery(options)}`);
    return response.data;
  },

  /**
   * Chat with AI about health data
   * @param {string} message - User message
   * @param {Array} history - Conversation history
   */
  async chat(message, history = []) {
    const response = await fitnessGeekService.post('/insights/chat', {
      message,
      history
    });
    return response.data;
  }
};

export default insightsService;
