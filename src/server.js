// Loading app.js also loads db.js, which reads the .env file.
const app = require('./app');

const port = process.env.PORT || 3000;

app.listen(port, (error) => {
  if (error) {
    console.error('Could not start the server:', error.message);
    process.exit(1);
  }
  console.log(`Server listening on http://localhost:${port}`);
});
