require('dotenv').config();

const express = require('express');
const app = express();
const port = process.env.PORT || 3000;

app.get('/', (_req, res) => {
  res.send('Moi truong website Phu My Ford da san sang.');
});

app.listen(port, '0.0.0.0', () => {
  console.log(`Website dang chay tren cong ${port}`);
});
