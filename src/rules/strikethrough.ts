import TurndownService from "turndown"

export default function strikethrough (turndownService: TurndownService) {
  turndownService.addRule('strikethrough', {
    filter: ['del', 's', 'strike'],
    replacement: function (content) {
      return '~' + content + '~'
    }
  })
}
