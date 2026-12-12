/** Structured JSON logger; silent when NODE_ENV=test. */
function write(level, message, fields) {
  if (process.env.NODE_ENV === 'test') return;
  console.log(JSON.stringify({ level, time: new Date().toISOString(), message, ...fields }));
}

export const logger = {
  info: (message, fields) => write('info', message, fields),
  error: (message, fields) => write('error', message, fields),
};
