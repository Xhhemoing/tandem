# Your first review and mini-app in Tandem

Six interviews start at 14:00. Each takes 30 minutes, with another 30 minutes for notes. Can the team finish by 16:30?

Try either review below. Both use fictional data and work without a model account. To build the counter, open the desktop project in the second exercise.

## Try the guest review in two tabs

1. Open the [phone demo](https://xhhemoing.github.io/tandem/#phone) and select **Create sample link**. Keep this tab open. Reloading clears the invitation.
2. Select **Open as guest** to open a second tab. To use your own phone instead, choose **Copy link** and send it privately to your phone. The link contains the sample text.
3. In the guest view, switch to **English** if needed. Enter `Alex` under **Your name**, choose **Request changes** under **Recommendation** and type `Add a ten-minute break.` under **Comments**.
4. Choose **Make a reply code** and **Copy code**. Return to the original tab, paste it into **Reply code** and choose **Check reply**.

The first tab should show **Request changes · Alex** and the comment. The sample stays in that tab. Keep guest links and reply codes out of public issues.

## Accept a revision on your computer

Use Tandem 0.8 or later. On Windows x64, download the portable ZIP from [GitHub Releases](https://github.com/Xhhemoing/tandem/releases), extract the entire archive and open **Desktop.cmd**. To run from a trusted [source checkout](https://github.com/Xhhemoing/tandem) with Node.js 24 or newer, use `npm start` from the repository root. No package installation is needed.

1. Choose **EN** before creating the sample. Switching languages changes the interface and leaves existing project text intact.
2. Open **Team workspace → Try a sample team → Check the interview schedule**.
3. Select **View original** to compare the original 120 minutes with the proposed 180 minutes. Six half-hour interviews take three hours. Including notes gives a 17:30 finish with no breaks.
4. Select **Accept revision**. Check that the accepted schedule says **17:30**. If you prefer to include a break, use **Request changes** before accepting and explain what is missing.

## Make a check counter

Select **Back to project → Project plugins → Import plugin**. Paste the code below, including its first line, and choose **Preview plugin**. The first line identifies this mini-app and requests no permissions. Tandem interprets a limited subset of JavaScript.

```tandem-sdk
// tandem-sdk-1 {"id":"interview-counter","version":1,"title":"Interview check","permissions":[]}
function init(){
  return {count:0};
}
function report(s){
  return "Checked "+s.count+" of 6";
}
function view(s){
  if(s.count===6){return stack(text(report(s)),button("reset","Start over"));}
  return stack(text(report(s)),button("count","Mark checked"));
}
function update(s,e){
  if(e.id==="reset"){return init();}
  return {count:s.count+1};
}
```

- In the preview, select **Mark checked** six times. The counter shows **Checked 6 of 6** and the button changes to **Start over**.
- Choose **Install in this project**. A new installation starts at zero because preview actions are temporary.
- Select **Mark checked** once. Close the mini-app and reopen it from **Project plugins** in the same project. You should see **Checked 1 of 6**.

## Build a shareable example from source

To try a larger app, use a trusted source checkout and a fresh folder name. In the repository root, run the SDK commands below. They create and check a separate **Release Desk** example.

```sh
node sdk.mjs init ./release-desk
node sdk.mjs check ./release-desk
node sdk.mjs test ./release-desk
node sdk.mjs pack ./release-desk
```

Look for three passing cases and a package at `release-desk/dist/release-desk.tandem.json`. To preview it, open **Project plugins → Import plugin**, choose that file and select **Preview plugin**. Review the requested permissions before you install it.

Read the [English SDK guide](SDK-EN.md) for the package format and test cases. To [show your work](https://github.com/Xhhemoing/tandem/issues/new?template=showcase.yml), give others a fictional input and a result they can verify. A public example link is optional.

## When you finish

To stop the local server, save any drafts and select **Project settings → Quit local service → Confirm quit**. This also disconnects other windows using the same service.

中文读者可从[手机示例](https://xhhemoing.github.io/tandem/#phone)或[并肩中文指南](../README.md)开始。想编写小应用，请看[中文 SDK 文档](SDK.md)。
