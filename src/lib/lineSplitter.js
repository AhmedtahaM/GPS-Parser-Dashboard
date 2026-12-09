// Turns a text stream into lines; used as a TransformStream transformer.
export class LineSplitter {
  constructor() {
    this.buffer = ''
  }

  transform(chunk, controller) {
    this.buffer += chunk
    const parts = this.buffer.split('\n')
    this.buffer = parts.pop()
    for (const part of parts) controller.enqueue(part.replace(/\r$/, ''))
  }

  flush(controller) {
    if (this.buffer) controller.enqueue(this.buffer.replace(/\r$/, ''))
    this.buffer = ''
  }
}
