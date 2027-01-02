export class Text {
  text: string;
  constructor(text = "") {
    this.text = text;
  }
}

export class VStack {
  children: unknown[];
  constructor(children: unknown[] = []) {
    this.children = children;
  }
}

export class HStack {
  children: unknown[];
  constructor(children: unknown[] = []) {
    this.children = children;
  }
}

export default {
  Text,
  VStack,
  HStack,
};
