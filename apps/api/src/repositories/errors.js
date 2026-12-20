export class ConditionFailed extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ConditionFailed";
    this.code = code;
  }
}
