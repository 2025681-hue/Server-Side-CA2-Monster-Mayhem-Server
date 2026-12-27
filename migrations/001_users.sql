CREATE TABLE users (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(50) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('free', 'paid', 'moderator') NOT NULL DEFAULT 'free',
  is_suspended BOOLEAN NOT NULL DEFAULT FALSE
);
