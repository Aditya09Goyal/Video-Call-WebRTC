import mongoose, { Schema } from "mongoose";

const userSchema = new Schema({
  name: {
    type: String,
    required: true,
  },
  username: {
    type: String,
    required: true,
    unique: true,
  },
  password: {
    type: String,
    required: true
  }
  // no "token" field: login tokens are signed JWTs and are never stored in the database
});

const User = mongoose.model("User", userSchema);

export { User };
