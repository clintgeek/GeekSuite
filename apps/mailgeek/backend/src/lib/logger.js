import { createLogger } from '@geeksuite/logger';

// Same level/pretty-print rules every backend uses (LOG_LEVEL env, else
// debug in dev / info in production). MailGeek logs who sent, how much and
// whether it left: never a body, an attachment or a key.
const logger = createLogger({ name: 'mailgeek' });

export default logger;
export { logger };
