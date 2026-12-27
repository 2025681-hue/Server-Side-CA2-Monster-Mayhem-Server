CREATE TABLE games (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  status ENUM('waiting', 'in_progress', 'finished') NOT NULL DEFAULT 'waiting',
  max_players TINYINT UNSIGNED NOT NULL,
  is_private BOOLEAN NOT NULL DEFAULT FALSE,
  invite_code VARCHAR(20) NULL UNIQUE,
  round_number INT UNSIGNED NOT NULL DEFAULT 0,
  turn_order JSON NULL,
  current_player_id INT UNSIGNED NULL,
  winner_id INT UNSIGNED NULL,
  created_by INT UNSIGNED NOT NULL,
  CHECK (max_players BETWEEN 2 AND 4),
  FOREIGN KEY (current_player_id) REFERENCES users (id),
  FOREIGN KEY (winner_id) REFERENCES users (id),
  FOREIGN KEY (created_by) REFERENCES users (id)
);
