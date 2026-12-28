const serverless = require('serverless-http');
const app = require('../../server');

const handler = serverless(app);

exports.handler = (event, context) => {
  if (!event.isBase64Encoded && typeof event.body === 'string') {
    let body = event.body;
    for (let i = 0; i < 2 && typeof body === 'string'; i += 1) {
      try {
        body = JSON.parse(body);
      } catch {
        break;
      }
    }
    event.body = body;
  }
  return handler(event, context);
};
