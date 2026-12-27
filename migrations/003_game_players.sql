CREATE TABLE game_players (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  game_id INT UNSIGNED NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  side ENUM('north', 'east', 'south', 'west') NOT NULL,
  monsters_removed INT UNSIGNED NOT NULL DEFAULT 0,
  is_eliminated BOOLEAN NOT NULL DEFAULT FALSE,
  has_placed_this_turn BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (game_id, user_id),
  UNIQUE (game_id, side),
  FOREIGN KEY (game_id) REFERENCES games (id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users (id)
);
