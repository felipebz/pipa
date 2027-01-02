# Changelog

## [0.12.0](https://github.com/felipebz/pipa/compare/v0.11.0...v0.12.0) (2027-01-02)


### Features

* ask before the Commit button of the changes panel has the agent commit ([df32e83](https://github.com/felipebz/pipa/commit/df32e8307c144924be48914df7040bc98a00ff54))
* load the messages from before a compaction, and read long conversations on another machine ([e80e623](https://github.com/felipebz/pipa/commit/e80e6231470a55ca7b401ab7c2582f71203f0631))
* mention pull requests and issues from the Git tab of the @ list ([74eacb1](https://github.com/felipebz/pipa/commit/74eacb1769c6ed789f30748cecef6d8fc7f7735b))
* open the session's local:// files from the chat ([ec97d98](https://github.com/felipebz/pipa/commit/ec97d981ebe10fefc721a2829df495e8e2c890be))
* pause the agent and continue from where it was ([1c5f581](https://github.com/felipebz/pipa/commit/1c5f581d1e5782ec3544095bd2b27c0fe20b042d))
* review a refused plan again from its card or the Mode menu ([789459a](https://github.com/felipebz/pipa/commit/789459a82a2689f86cb43da540f54a7872d05a59))
* show /tan side agents in the conversation and after reopening it ([f762c3a](https://github.com/felipebz/pipa/commit/f762c3a19c687b7e2dd66de17cc335baca7bfbc9))
* show when the advisor is reviewing and keep the tab awake meanwhile ([1e2e0f3](https://github.com/felipebz/pipa/commit/1e2e0f32d7d30e9686b34f15db7a13fd86433d90))


### Bug Fixes

* **deps:** update the omp SDK and use its types for advisor reviews and session leases ([e2fef94](https://github.com/felipebz/pipa/commit/e2fef945b3f05932130ff60d1e4193b025bea72a))


### Performance Improvements

* the conversation tree opens at once however long it is ([7b520cc](https://github.com/felipebz/pipa/commit/7b520cc376cbbfdc28bf0623823d2b76ee3c26b6))

## [0.11.0](https://github.com/felipebz/pipa/compare/v0.10.0...v0.11.0) (2026-12-31)


### Features

* a button clears the conversation filter in the sidebar ([1c36b8f](https://github.com/felipebz/pipa/commit/1c36b8f927b976342ef520b180c3cb8fed1d4679))
* a commit button in the changes panel, and /commit short in the conversation ([b1bf1cb](https://github.com/felipebz/pipa/commit/b1bf1cb0de3bbc6c74787cdc8cf4189cefbe2cb4))
* a reopened conversation shows the subagents that eval started ([9a4bbf3](https://github.com/felipebz/pipa/commit/9a4bbf341b03b38c8fd45e9c7f30ba67ceb5ab0e))
* choose the model of each kind of subagent in the settings ([0fb34f4](https://github.com/felipebz/pipa/commit/0fb34f4ceb37e58860ecae92a6e19d1b62643bfd))
* say when the open conversation is in use in another omp ([8d2aecb](https://github.com/felipebz/pipa/commit/8d2aecb7e8975f17f77746c525553a6429363954))
* the agent can notify the user as it works ([4a8c451](https://github.com/felipebz/pipa/commit/4a8c451bc63d20e452b157d6e1c2bb29bda3d5c8))
* the agent can schedule a message in its conversation ([1f7f6a0](https://github.com/felipebz/pipa/commit/1f7f6a0514c890d3c0e3f87d76b0ffe199cfa0bb))
* the agent can suggest a conversation, which the user opens or not ([2ed4e16](https://github.com/felipebz/pipa/commit/2ed4e16a997c2618c47ba3f2884a1921fb6ecaa2))


### Bug Fixes

* the first message after a tab wakes no longer covers an earlier one ([35b6a75](https://github.com/felipebz/pipa/commit/35b6a75954f5531cb7a97c753de1fc66bd7992f0))

## [0.10.0](https://github.com/felipebz/pipa/compare/v0.9.0...v0.10.0) (2026-12-31)


### Features

* mention another conversation with @ in the composer ([af5895a](https://github.com/felipebz/pipa/commit/af5895aaf946bb904c2256396769eb3370f68133))
* mention git changes, branches and commits with @ in the composer ([69f1acc](https://github.com/felipebz/pipa/commit/69f1acc3b446bfcf1a30490a2bfde69d3722e553))
* neutral grey palette, with a quieter sidebar, prompt and composer ([8b648cd](https://github.com/felipebz/pipa/commit/8b648cd54083dcd61fc3c1e1d6be05c91db20ba2))
* the context meter shows where omp compacts on its own ([3e6f25f](https://github.com/felipebz/pipa/commit/3e6f25fc9e90fb64702239835a418ee486801214))
* the conversation shows the files a command changed ([acd2291](https://github.com/felipebz/pipa/commit/acd2291fe7a5f63ad8c62c784f43e42c8523007f))
* the eval card shows the media files it made ([93ecd33](https://github.com/felipebz/pipa/commit/93ecd339091b09b17fe0d8c2f6f8f2f92a1fd09f))
* the Subagents panel shows the items of a workpool instead of omp's template ([cf250c1](https://github.com/felipebz/pipa/commit/cf250c16f94a78c93879b40df30605e3f629a971))
* tool cards with an icon per tool, closer together, open in a panel ([4c3bb60](https://github.com/felipebz/pipa/commit/4c3bb60ea99d08f13acae8e9939fd4fce4ec5f66))


### Bug Fixes

* an address with much punctuation no longer freezes the window ([a04b658](https://github.com/felipebz/pipa/commit/a04b6584f9fd6cda1ae0d2c5ed8bb80e38f91649))
* the composer's hint says @ is for mentions, not only files ([2572665](https://github.com/felipebz/pipa/commit/25726650ee31e49222dacd53cf25c4b9537ebe90))

## [0.9.0](https://github.com/felipebz/pipa/compare/v0.8.0...v0.9.0) (2026-12-30)


### Features

* switch omp's model presets from the model picker ([19e90eb](https://github.com/felipebz/pipa/commit/19e90ebbc37da3c54696458c0c946c4281a9e846))


### Bug Fixes

* **deps:** update github.com/can1357/oh-my-pi/sdk/go/omp-rpc digest to c293f2d ([b2bc86c](https://github.com/felipebz/pipa/commit/b2bc86c9c87b4a513e03a6138bc0716a04808402))
* **deps:** update github.com/can1357/oh-my-pi/sdk/go/omp-rpc digest to c293f2d ([2f00ca7](https://github.com/felipebz/pipa/commit/2f00ca76bab0b84f50313bbc4a2cd165f5c1ed40))
* the composer's bar no longer ends up a pixel too wide ([572cb59](https://github.com/felipebz/pipa/commit/572cb59892acdbb6e840fc5c2c446dc7837a86a5))
* the row under a reply is on one line, and its Copy is written as the others ([f3fd116](https://github.com/felipebz/pipa/commit/f3fd1167e25ab2ed647db0fc56f8ec71d6ed7491))
* the signs in the changes panel look the same on every system ([82a8df5](https://github.com/felipebz/pipa/commit/82a8df52d6273a4896c86664236f5f2a3fcb9570))
* the signs of the interface look the same on every system ([63026b6](https://github.com/felipebz/pipa/commit/63026b67314fe8f8ae9fd10d7f4627cc8dd787c8))
* the usage panel reads the credits line of omp 19.8.16 ([c022b90](https://github.com/felipebz/pipa/commit/c022b90da82b90fbd7d30b7750aaba75840603dd))

## [0.8.0](https://github.com/felipebz/pipa/compare/v0.7.0...v0.8.0) (2026-12-29)


### Features

* choosing a message in the tree shows it, and moving the conversation is a button ([bd7feed](https://github.com/felipebz/pipa/commit/bd7feed415e6b0ae9ae64965b38421653bb5df7e))
* pin replies, to go back to a long plan while working on it ([e9eee06](https://github.com/felipebz/pipa/commit/e9eee0659e263dffdd4a28cf73d6dbaf6e96cdbd))
* the tree opens on the current point and is used with the arrow keys ([6276494](https://github.com/felipebz/pipa/commit/6276494dafbc2e83e9660e879d853824c7d44454))


### Bug Fixes

* **deps:** update fontsource monorepo to v6 ([75a9005](https://github.com/felipebz/pipa/commit/75a9005f563d5de101696c168a60138aee50421e))
* **deps:** update fontsource monorepo to v6 ([e464b81](https://github.com/felipebz/pipa/commit/e464b815eb77f0a821a0e3873012a62921fdcdac))
* **deps:** update github.com/can1357/oh-my-pi/sdk/go/omp-rpc digest to d8edcc4 ([4a1d610](https://github.com/felipebz/pipa/commit/4a1d61012f028c195d173685fbb6449537504b18))
* **deps:** update github.com/can1357/oh-my-pi/sdk/go/omp-rpc digest to d8edcc4 ([0629658](https://github.com/felipebz/pipa/commit/062965874c9497d40cf8dd18806f0f98ea703667))
* reopened tabs not used yet show in the sidebar that they are asleep ([80c0249](https://github.com/felipebz/pipa/commit/80c0249dafcfd1d70260a37fb6e6a94d0a352fc5))
* text made to be slow to read no longer freezes the window ([1128d9e](https://github.com/felipebz/pipa/commit/1128d9eb81f55d7c0ce928c03b32efe2a7ec7159))
* the tree marks the current point in a reopened conversation ([c826312](https://github.com/felipebz/pipa/commit/c826312402decfc8db1fef47f70d82351bdbde04))

## [0.7.0](https://github.com/felipebz/pipa/compare/v0.6.0...v0.7.0) (2026-12-27)


### Features

* a conversation whose folder is gone can go on in another one ([11df4e0](https://github.com/felipebz/pipa/commit/11df4e063a371aaa91aa7738f00c279d86361ec4))
* a copy of the conversation can go to a worktree, and the original stays ([20fd15c](https://github.com/felipebz/pipa/commit/20fd15ce93d8e4bb366e2d9c83857c8b617e44c3))
* a tab follows its conversation when omp moves it to another folder ([d0ef071](https://github.com/felipebz/pipa/commit/d0ef07101c998b48d892cb1b8db1c61e2353a037))
* editing an earlier message keeps the draft ([69e18ff](https://github.com/felipebz/pipa/commit/69e18ffc8f9cf6e336fffb56f041a5632fa316ef))
* experimental support for macOS ([201e873](https://github.com/felipebz/pipa/commit/201e8730c286db725f2e99828585cc55b159999f))
* idle tabs sleep and give back the memory of their omp ([d94dfc6](https://github.com/felipebz/pipa/commit/d94dfc695646ea72a63c301f5bf49ac339021326))
* remove a conversation's worktree when its work is done ([42b9ba8](https://github.com/felipebz/pipa/commit/42b9ba86563e4f1359459538441c49b78d5a6672))
* start a conversation in a worktree, or move one there, from the menus ([8012de8](https://github.com/felipebz/pipa/commit/8012de8b51ffd6d679c9e950c65d84e1d50cae61))
* the conversation list shows only what helps to find one ([eb45fc3](https://github.com/felipebz/pipa/commit/eb45fc36b3d693cbe366ff62be7a675c0d82cee5))
* the sidebar's folder filter takes a project and its worktrees as one ([d411a0f](https://github.com/felipebz/pipa/commit/d411a0f39d59895723790348377c7f3cb1ceb16a))


### Bug Fixes

* a search closed as it goes to a match leaves no marks behind ([f946d25](https://github.com/felipebz/pipa/commit/f946d250bd32fbe0c80c4f7acdc67220b3f3bbe3))
* list the module that macOS support brought in ([d3ccfe4](https://github.com/felipebz/pipa/commit/d3ccfe4ccd78e37e56a250232d2f219024cac15d))
* moving to a worktree with a message queued is not shown as a failure ([8eb0a10](https://github.com/felipebz/pipa/commit/8eb0a10bfdd1b7af14320a73fe6694041600884e))
* offer the question itself when a side answer suggests sending it as is ([df6ee91](https://github.com/felipebz/pipa/commit/df6ee916c8fa2193c2dda6c9c8b8b73dd6a9e656))
* on Windows, omp has time to save where the conversation was before it ends ([f9805b5](https://github.com/felipebz/pipa/commit/f9805b5527238e3b6ed180568d67ef68b4deccc0))
* scrolling up lets go of a reply, and other small interface fixes ([0bb7ef0](https://github.com/felipebz/pipa/commit/0bb7ef0c3a2f0b3e45d0cbce807bf461b352b217))
* search in a conversation shows every match it counts ([5f34048](https://github.com/felipebz/pipa/commit/5f34048783b912e5ff392d4d9e093cbeb284fb22))
* the model picker and the MCP screen keep the focus, and say what a choice changes ([80582b3](https://github.com/felipebz/pipa/commit/80582b346c5008a471cd6419ce7888120d6f7001))

## [0.6.0](https://github.com/felipebz/pipa/compare/v0.5.0...v0.6.0) (2026-12-27)


### Features

* a folder on another machine lists its conversations before omp starts ([12273a8](https://github.com/felipebz/pipa/commit/12273a83ad55cc01a8785e0479d120d3033ef2ae))
* a tab on another machine can use this machine's accounts ([1296f60](https://github.com/felipebz/pipa/commit/1296f602d5f0bb8c1082c684c6e0b2f5f763c9a3))
* a tab on another machine reconnects without splitting the conversation ([79424e9](https://github.com/felipebz/pipa/commit/79424e9ca3248db8908530b1df5c74502ff6726d))
* conversations on another machine can be reopened ([0905825](https://github.com/felipebz/pipa/commit/090582585bf801c470bcd5010c31b1c7432356fe))
* conversations on another machine, over SSH ([078d83b](https://github.com/felipebz/pipa/commit/078d83b8883f2e1cdc39e51fe9ce65e9b97fb2ca))
* each reply shows how fast it was generated ([5ec43f5](https://github.com/felipebz/pipa/commit/5ec43f5d1be1ad840b61e3ccc998f94fcd6c4be4))
* opening pipa again brings up the window already open ([f43ebf1](https://github.com/felipebz/pipa/commit/f43ebf1ffe0486a36635feb8cadc340d9ef272f1))
* pipa runs omp's auth gateway while a tab needs it ([b61a7e6](https://github.com/felipebz/pipa/commit/b61a7e69a9694821de95d17266ebe67491e8e1a8))
* pipa shows what ssh asks as it connects ([31a08d7](https://github.com/felipebz/pipa/commit/31a08d7daa671c3d7abbbcf3203053f63737ee60))
* pipa tells you when a new version of itself is out ([f846023](https://github.com/felipebz/pipa/commit/f84602313255479843909e97bed79191beed8a73))
* the sidebar's folder icon opens recent folders and other machines ([1dd6801](https://github.com/felipebz/pipa/commit/1dd6801a7afcca9cbbac5a0f4fa702f9961e6be3))
* the Windows taskbar icon shows how many tabs need you ([60b98a6](https://github.com/felipebz/pipa/commit/60b98a6e5442acae9ab79fc484e95215b418ad65))
* try again a reply that the end of omp cut short ([f30c4d5](https://github.com/felipebz/pipa/commit/f30c4d57ebfc8e063311d3e402884ec3f221b9b2))
* your messages show when they were sent ([8ad762f](https://github.com/felipebz/pipa/commit/8ad762fc8b26c0633de6a1074a59078980d46d22))


### Bug Fixes

* a conversation left in plan mode reopens in it ([61ed1a7](https://github.com/felipebz/pipa/commit/61ed1a7fce36415142e87ab723d1441098b73262))
* a fork keeps plan mode in both conversations ([b701bd4](https://github.com/felipebz/pipa/commit/b701bd41f32207293776b1d17daffc4d818d1528))
* a long loop in a command no longer makes omp stop ([f9ea726](https://github.com/felipebz/pipa/commit/f9ea7267ebb3a7e7cef8661e50dc2ca1127581af))
* a machine without accounts lists its conversations ([ad3b549](https://github.com/felipebz/pipa/commit/ad3b549f1bed5d30f752693f140046b2a3e041b3))
* plan mode stays on when omp restarts ([6051e70](https://github.com/felipebz/pipa/commit/6051e70fd2b69a6f5e44d7625c248c571fe11b7f))
* starting over always says that plan mode is off ([328c139](https://github.com/felipebz/pipa/commit/328c139c5440ba93c5dc8a6a2d2c522bb3a5b4d6))
* the approval mode of a conversation on another machine is shown ([735c318](https://github.com/felipebz/pipa/commit/735c318f0559fed3c6465df8535269b90eb181ae))
* the focus ring of a primary button follows its cut corners ([2f23c01](https://github.com/felipebz/pipa/commit/2f23c0133f1327e54f52dad60d21de8a0f12130c))
* the Windows Task Manager shows pipa by its name ([4d82235](https://github.com/felipebz/pipa/commit/4d8223576406d2a0a8298f5b53d029885148a3bd))


### Performance Improvements

* streaming replies, subagents and idle tabs take far less CPU and memory ([83ab159](https://github.com/felipebz/pipa/commit/83ab159dc1da5b8315cc426a2122da0cd1d4e07b))

## [0.5.0](https://github.com/felipebz/pipa/compare/v0.4.0...v0.5.0) (2026-12-25)


### Features

* images, Markdown and text files open in a viewer inside pipa ([f98e16d](https://github.com/felipebz/pipa/commit/f98e16dac6a822358969210773e839023858fd50))
* the sidebar and the side panels can be resized ([06a4fa3](https://github.com/felipebz/pipa/commit/06a4fa34f0485813529eb1f01b0ceefce20aea16))


### Bug Fixes

* a file omp found elsewhere opens from its read card ([04d932d](https://github.com/felipebz/pipa/commit/04d932d6c28e705d6bb4cb2ee6bdfaf334930e49))
* a file with no known line opens without moving the editor's cursor ([ae15413](https://github.com/felipebz/pipa/commit/ae15413927a47279f5e0fbbace4069fec968e784))
* a link to a file in a reply opens at its line ([7460a2b](https://github.com/felipebz/pipa/commit/7460a2b734740a017175e5884df1d9374efc1698))
* adding a folder stays on show in the list of the conversation's folders ([9362e87](https://github.com/felipebz/pipa/commit/9362e87b457609a025fc0a3ffecaac889b7e15bb))


### Performance Improvements

* the working indicators no longer redraw the window at the screen's rate ([0f1f905](https://github.com/felipebz/pipa/commit/0f1f90519415b988ead641c170ade0661d994bd9))

## [0.4.0](https://github.com/felipebz/pipa/compare/v0.3.0...v0.4.0) (2026-12-24)


### Features

* a screen for omp's plugins: what is installed, the catalog and the marketplaces, beside the MCP servers ([40b80c9](https://github.com/felipebz/pipa/commit/40b80c92a8af06876327e9c2d2ac739db0d65fa6))
* deleted conversations go to the trash ([69117d4](https://github.com/felipebz/pipa/commit/69117d439b755d86086eb960584785c9a9f6382b))
* running subagents in a box like the plan's above the composer, no longer listed as jobs too ([50df20a](https://github.com/felipebz/pipa/commit/50df20ab3d1db6cc0ed888bd95b31289305625ff))
* set an objective with questions (/guided-goal) from the Mode chip, and objectives in Markdown told in a line ([bf1bc2a](https://github.com/felipebz/pipa/commit/bf1bc2aa41053e5154ea8ae3222c12f272a87779))
* short titles of the reasoning in place of its summary, with omp's thinkingTitles ([b228b27](https://github.com/felipebz/pipa/commit/b228b276a2accb956de698a6a0657ea22a0ac97d))
* side questions follow omp's btw.inject setting ([239f5f4](https://github.com/felipebz/pipa/commit/239f5f4ffb239aee5fd20a52ef3d9ab8a7862496))


### Bug Fixes

* a message sent with the conversation scrolled up brings it to the end ([666c376](https://github.com/felipebz/pipa/commit/666c3767c04a32fc1bbdf63b3575a044ea2899c8))
* a message typed for a subagent stays with that subagent ([8ad0042](https://github.com/felipebz/pipa/commit/8ad0042a6f59a179de26dc5c099bada6478ed19d))
* a stopped reply always says so, and the keyboard reaches its actions and the plan's ([b9fc0cb](https://github.com/felipebz/pipa/commit/b9fc0cbc03a9eae73334b1ca6a5bc9de504f7dce))
* a subagent's time counts while it runs, and its call's card ends with the last of them ([0f0559e](https://github.com/felipebz/pipa/commit/0f0559ef0bb6c30ea9c758910c29588cac5ed7f6))
* a web page the agent read opens in the browser, not the editor ([af6c765](https://github.com/felipebz/pipa/commit/af6c7653dd9d435343b847804c965d9e677713f2))
* Ctrl+Z undoes one step on Linux, so a draft cleared with Esc comes back ([9c9e899](https://github.com/felipebz/pipa/commit/9c9e899a5dd972c55fecb0d586607bed489076c8))
* **deps:** update github.com/can1357/oh-my-pi/sdk/go/omp-rpc digest to 36a02a9 ([dd8db00](https://github.com/felipebz/pipa/commit/dd8db00149b0086aa19148d615cf63ac0f8e2ed4))
* **deps:** update github.com/can1357/oh-my-pi/sdk/go/omp-rpc digest to 36a02a9 ([63935d8](https://github.com/felipebz/pipa/commit/63935d890be90b9fdf1d7b659884cc64bd7f1580))
* **deps:** update wails to v3.2.0 ([38bb3c0](https://github.com/felipebz/pipa/commit/38bb3c0df0b4d72c31d72c298d5056eea39ca962))
* images attached from files are no longer blocked ([7af02dd](https://github.com/felipebz/pipa/commit/7af02dd883d611803e25c33b67f604405599b962))
* many open tabs scroll in the sidebar, so the search and the footer stay in the window ([7be94ee](https://github.com/felipebz/pipa/commit/7be94eeb4c66735a5004db4a7c49ab41dcf69f78))
* number keys no longer enable tool calls written as text ([7bf56e3](https://github.com/felipebz/pipa/commit/7bf56e39dabc1fee81388348e9e2408ffad4cbf1))
* number keys no longer grant permanent approvals ([587f5e7](https://github.com/felipebz/pipa/commit/587f5e79bd0cc6a065779d385a201fef92d3e269))
* omp's errors show the line that says why first ([178a884](https://github.com/felipebz/pipa/commit/178a884aa9105918bffaf663ac332fcc2cb033d0))
* right-clicking a link no longer opens it ([9f34200](https://github.com/felipebz/pipa/commit/9f3420081a35b69ddc8bfd087e066499956a5429))
* the approval chip follows omp's mode when it changes outside its menu ([2e269e3](https://github.com/felipebz/pipa/commit/2e269e3c516319b7ab76d62f682065552b772104))
* the keyboard focus goes back to the composer, shows on every control and never leaves the window ([0e132a9](https://github.com/felipebz/pipa/commit/0e132a93204edf249fcde3d2e187ec37f0fda56f))
* the queue and Stop stay at hand while a request waits ([140ee60](https://github.com/felipebz/pipa/commit/140ee60c6855e57524a8555c49706eeeac20e5cf))
* the tree opens on the conversation's current point ([3c1020c](https://github.com/felipebz/pipa/commit/3c1020cb0e4980ec3ec00a673151056a65859197))
* the window fits the screen on Linux ([7eda14c](https://github.com/felipebz/pipa/commit/7eda14c2f77861d11170f0bbd14b0160950ddd27))

## [0.3.0](https://github.com/felipebz/pipa/compare/v0.2.0...v0.3.0) (2026-12-23)


### Features

* @ suggestions and links in replies reach the files of added folders ([d4b1ad4](https://github.com/felipebz/pipa/commit/d4b1ad405c0d3279da95874656f82e19a0eb3b69))
* background jobs of a conversation, listed above the composer and cancellable ([a131e66](https://github.com/felipebz/pipa/commit/a131e6611408ece7c8faddee1d754ff1029ce193))
* closing a tab or pipa, or changing the approval mode, warns of background jobs and ends them ([ef7b8e8](https://github.com/felipebz/pipa/commit/ef7b8e84272e867bc64a26ad39efa21337d1706c))
* folders added to a conversation, beside its own in the header, to list, add and remove ([d1068f6](https://github.com/felipebz/pipa/commit/d1068f6f7dba28fb7901ba4f68746e991164929f))
* loop mode in the composer's mode chip, with a limit, a condition and what is left of it ([badcfb5](https://github.com/felipebz/pipa/commit/badcfb511e9bb28e9a90538701b1b96d846d2111))
* the changes panel lists the repositories of added folders, and the agent's edits outside git ([f38e81c](https://github.com/felipebz/pipa/commit/f38e81c199a23acc7fd8ad59df95cb94f1ad9fb3))
* the composer becomes a shell for ! commands, shown with their output as one block ([8103efc](https://github.com/felipebz/pipa/commit/8103efc084c95c775df09ec2daee2e57ad98bf48))
* the model of each omp role is set in the settings, and the default of new conversations from the model picker ([3d04800](https://github.com/felipebz/pipa/commit/3d048002f8bf63a0a1a7ba7813b38c2373c80a75))
* the usage panel lists each saved reset omp names, to choose the one to spend ([04cf1cb](https://github.com/felipebz/pipa/commit/04cf1cb7f010bfdc21a7054e513a3c81c5b1a578))


### Bug Fixes

* a plan mode change omp refuses says why ([a02efc9](https://github.com/felipebz/pipa/commit/a02efc9e41b53e5c78add6f0508190d0ec44760b))
* a running ! command is asked about and cancelled on close, holds restarts, and search finds it ([aaaa77e](https://github.com/felipebz/pipa/commit/aaaa77ef330943b9116fb88349c9f73435b3b2d5))
* **deps:** update github.com/can1357/oh-my-pi/sdk/go/omp-rpc digest to f98c4d9 ([8ee4088](https://github.com/felipebz/pipa/commit/8ee4088b4b79372f97bf9f4476b2d3ffbe87b1dc))
* **deps:** update github.com/can1357/oh-my-pi/sdk/go/omp-rpc digest to f98c4d9 ([c007e73](https://github.com/felipebz/pipa/commit/c007e73ec6859d8fedb5d3bee817b0e6a96dea92))
* read /jobs as soon as a tool leaves a job running ([9c791ad](https://github.com/felipebz/pipa/commit/9c791ad1547f7e618d313cc2d9560a00cde17be1))
* the summary of an account's saved resets is in the app's language ([9cc9c36](https://github.com/felipebz/pipa/commit/9cc9c36630519f4dfbd4941491c856c3620128e1))

## [0.2.0](https://github.com/felipebz/pipa/compare/v0.1.0...v0.2.0) (2026-12-21)


### Features

* draw the flying kite's tail as the icon's folded ribbon ([d870a8f](https://github.com/felipebz/pipa/commit/d870a8f281f6e48b014254bcb1e6eb20e1890501))
* env, headers and OAuth client of an MCP server, written to its mcp.json ([1c83094](https://github.com/felipebz/pipa/commit/1c83094fd980051a1c67fc773a124d7791dbb9c1))
* export a conversation as HTML from its menu in the lists ([a5c0b64](https://github.com/felipebz/pipa/commit/a5c0b6485842cd6bb22dee50b4bb308cf965eabf))
* keep a code block's header in view while it scrolls ([91a38ab](https://github.com/felipebz/pipa/commit/91a38ab0a7a8dc9bc63a5c3534c51f5b6235b406))
* log in to an account from the dialog when omp has no model to start with ([edb4693](https://github.com/felipebz/pipa/commit/edb4693284e1f99e5d4a84bffbc227ed56336c1f))
* manage a tab's MCP servers over omp's /mcp commands ([b8f10b0](https://github.com/felipebz/pipa/commit/b8f10b0b7f4005da3143e8e77640dfe1326384f2))
* model picker lists every role of a model ([46e6257](https://github.com/felipebz/pipa/commit/46e625771cc3a927beb49b244739abce7284a56b))
* omp's advisor: switch, model, notes and review activity ([a95817f](https://github.com/felipebz/pipa/commit/a95817fc90c0aa04bd24870245a33b129539b549))
* omp's own settings in a section of Settings, read and written through omp config ([8dc5312](https://github.com/felipebz/pipa/commit/8dc5312b838f040a76d170267d6735ac2de1908a))
* omp's slow mode in the model picker, marked on the model chip ([f439a63](https://github.com/felipebz/pipa/commit/f439a630adec9a1c6b79d761be31f717234ae330))
* open the model picker with Alt+M ([a58efaf](https://github.com/felipebz/pipa/commit/a58efaf088beb20443b502997b966e2b82187af0))
* revert only the diff the panel showed, keeping the current version in the trash ([5686016](https://github.com/felipebz/pipa/commit/56860166616460772e8eb9b232ae8a5db5ff6eb9))
* run a shell command from the composer with a ! prefix ([903f21c](https://github.com/felipebz/pipa/commit/903f21cd5943fc2db521639724b8793560e3694d))
* send a queued follow-up now ([be89e66](https://github.com/felipebz/pipa/commit/be89e662a5c08678f6fb880aba6fab2ad5b1f02d))
* show a server's tested tools in a folded, grouped, filterable list ([7982d4e](https://github.com/felipebz/pipa/commit/7982d4e13c3fdc06f861d113f7e0e0df88879edb))
* show omp's automatic retry with its reason and a way to stop it ([2b66673](https://github.com/felipebz/pipa/commit/2b6667343f4250eb5bac93fc88e91e81969e13d0))
* show the effort omp's auto mode chose on the thinking chip ([056b3d4](https://github.com/felipebz/pipa/commit/056b3d4f080e958cef79c4ce7b0f3b46581ea119))


### Bug Fixes

* answer Space on the sidebar's items and the arrow keys in the menus ([6f53cb8](https://github.com/felipebz/pipa/commit/6f53cb8dbb7d4863ee6a20e50fe40caeb9b15653))
* **deps:** update dependency mermaid to v13 ([79fa5b7](https://github.com/felipebz/pipa/commit/79fa5b78c988210ec098b94385c2027a9252b7bd))
* **deps:** update github.com/can1357/oh-my-pi/sdk/go/omp-rpc digest to 4428cb0 ([e8ce493](https://github.com/felipebz/pipa/commit/e8ce493acee23f494c89fd49a3ad6fc4c4ceae8a))
* **deps:** update github.com/can1357/oh-my-pi/sdk/go/omp-rpc digest to 4428cb0 ([fc8811d](https://github.com/felipebz/pipa/commit/fc8811de1204805020354a328c4ef55ac5ef44e8))
* drop the $ before a shell command in its card ([e923282](https://github.com/felipebz/pipa/commit/e923282b8b1c9e1b13b39907d8022cadc57a905c))
* give the programs pipa starts the PATH of the user's login shell ([0fa54af](https://github.com/felipebz/pipa/commit/0fa54aff615d18584610de4e2bbf710ca1d9ae22))
* keep the shortcut legible on the secondary welcome button ([50d1e89](https://github.com/felipebz/pipa/commit/50d1e890411e335da8604bb383e23734ab87d831))
* name a tab as the conversation list does, not by what compaction left ([4c5e0f5](https://github.com/felipebz/pipa/commit/4c5e0f52c0e9f88531036eca51370a6aa77fef40))
* name the file in the header of an edit call in hashline and patch forms ([95a7c5b](https://github.com/felipebz/pipa/commit/95a7c5b451192a7e588f0f91bfd22e06fe0aa800))
* search shows where a match is, opening the command that hides it ([e23e5ba](https://github.com/felipebz/pipa/commit/e23e5ba9e8fec1863c8a76461f8305698fb935b3))
* show a shell command that spans lines, heredoc body included, with its line breaks ([2395668](https://github.com/felipebz/pipa/commit/23956680c15ce49bbf4543e571277c09d8570654))
* unblock the goal once plan mode is turned off ([2f74a7e](https://github.com/felipebz/pipa/commit/2f74a7e47170f76f38f0072ff2843994f9f69595))

## 0.1.0 (2026-12-20)


### Features

* add a settings dialog with general, notification and about sections ([ba9e1e6](https://github.com/felipebz/pipa/commit/ba9e1e6a76a5e8c571c943883ee0ea03aa1fde97))
* add a think trigger and English replies to fakemodel ([6a0c63d](https://github.com/felipebz/pipa/commit/6a0c63d5c4dda63b80dd4c0fbe4bca81aaa3efbd))
* add frontend type scale and improve prose spacing ([5baf1b5](https://github.com/felipebz/pipa/commit/5baf1b53983e41965127fc6070b695aa3debbbf0))
* add local Linux install tasks ([7c8ab9f](https://github.com/felipebz/pipa/commit/7c8ab9fdfb51427304b6381bcf2150c7945f88b6))
* add local windows install task ([c0c949d](https://github.com/felipebz/pipa/commit/c0c949dffac0a20b1a101ed73de2b60dc4c229c8))
* **approval:** keep a tab's chosen approval mode with its conversation ([35bd63e](https://github.com/felipebz/pipa/commit/35bd63e23731e0b3b0cd70b1215487289d0d822b))
* ask before closing a tab that would lose work, and reopen closed tabs with Ctrl+Shift+T ([653ae61](https://github.com/felipebz/pipa/commit/653ae6130d5280876027032cb07d2f498bb7b20b))
* ask side questions (/btw) in a panel without interrupting the conversation ([9d2456f](https://github.com/felipebz/pipa/commit/9d2456ff3b96708c6f2109f61a9c218f97dcdc2c))
* attach binary and oversized files by path only ([2909c13](https://github.com/felipebz/pipa/commit/2909c134e8d98cc953fd1576f36ec90c1f6a754e))
* attach images to messages by paste, drop or file picker ([485817f](https://github.com/felipebz/pipa/commit/485817f6e457d9efc93b974eb42ece39b058814f))
* attach text and code files in the composer; clamp interface and code scale ([143cc73](https://github.com/felipebz/pipa/commit/143cc73aed24ada2fc020f1711d96f3972dcf5e3))
* break the context window down by category in the context menu ([e01f9e0](https://github.com/felipebz/pipa/commit/e01f9e0263eb93d4640a521e8d61b3f2d73281f5))
* bundle IBM Plex Sans and JetBrains Mono from Fontsource ([75e4017](https://github.com/felipebz/pipa/commit/75e4017982726d8b2b788463c95bf6dee3aea277))
* call regenerating a reply retry, like retrying a prompt ([1bae23a](https://github.com/felipebz/pipa/commit/1bae23a45f428ecd5b70a66746b98cc4a69c8ff3))
* check for and install omp updates from pipa ([0e03b70](https://github.com/felipebz/pipa/commit/0e03b7076cc6e3f4ade124c735bc59c97301df24))
* clear the composer draft with Escape ([c1a812d](https://github.com/felipebz/pipa/commit/c1a812defdee2719eb4a845069739ae572d6e898))
* compact, shake, hand off or clear the context from the context meter ([c02f000](https://github.com/felipebz/pipa/commit/c02f00024089147ae46b824eedfd98a9b8e859d5))
* complete slash commands from omp's catalog ([abb2213](https://github.com/felipebz/pipa/commit/abb2213b20043100def901b4f16041c2692221d5))
* confirm closing while conversations are working ([0a8024d](https://github.com/felipebz/pipa/commit/0a8024da7c586315762a4117a5d92eb95c164c35))
* describe only the chosen mode in the approval menu ([e9aeeec](https://github.com/felipebz/pipa/commit/e9aeeece3aa449f5e38d05db370888fe2e7559c7))
* edit, retry and switch between conversation branches ([f2ae252](https://github.com/felipebz/pipa/commit/f2ae252904d03448c6f99b2cc5bd1b488f82496f))
* find in a conversation with Ctrl+F ([a1a7fd6](https://github.com/felipebz/pipa/commit/a1a7fd6121ef417aa1fffeb1dca842d3ff1c4069))
* find omp installed by install.ps1, bun or npm on Windows ([8098985](https://github.com/felipebz/pipa/commit/809898597a7fa78dc5a1228f62050a9d51387191))
* give the UI its own look ([617ad78](https://github.com/felipebz/pipa/commit/617ad78fff7f2b6dfb1f74fda2ce684d5a4d27b0))
* group changes by repository in folders holding several ([7b75865](https://github.com/felipebz/pipa/commit/7b75865879844831df2ae219afbecbe7087934b0))
* highlight omp's magic keywords ([370f5a4](https://github.com/felipebz/pipa/commit/370f5a43a0d7545590dfb4c90153e8de662ec087))
* highlight tool outputs by file language ([89108df](https://github.com/felipebz/pipa/commit/89108df05f45b293a2078217e9fc64771fac33c3))
* initial prototype ([62bce0f](https://github.com/felipebz/pipa/commit/62bce0fcdbfaf64f17a59439703a0ea4838cf1a5))
* keep background subagents visible after abort and allow cancelling them ([7f61d84](https://github.com/felipebz/pipa/commit/7f61d84c5cc411ae0ee26a3e1fa2bd84ab76d894))
* keep each tab's reading position, search, panel selections and focus while another tab shows ([a504e09](https://github.com/felipebz/pipa/commit/a504e09059cad6465cd07aff253f46c11cdd1be4))
* keep the jump-to-latest button above the composer, over a fade ([91cf1a6](https://github.com/felipebz/pipa/commit/91cf1a697c910383e57b0b58277d1681b14c10b3))
* keep thinking folded by choice and follow omp's hideThinkingBlock ([efa4309](https://github.com/felipebz/pipa/commit/efa4309c6f75a28ff82b73fdcf0735c64bb2e608))
* mention files with @ in the composer ([dfe78ec](https://github.com/felipebz/pipa/commit/dfe78ecf319acfc24c4bfd213c0908074a54e3a2))
* merge plan and objective into a Mode chip ([6106f73](https://github.com/felipebz/pipa/commit/6106f7381b674fc902ecf61c0280baeda896ed1b))
* notify when a tab needs attention in the background ([b996c78](https://github.com/felipebz/pipa/commit/b996c78af9420e69603f71e34c482b69f1deefa4))
* open files named in the conversation in the editor at their line ([f319cc6](https://github.com/felipebz/pipa/commit/f319cc66b732e799adea4ff67d5872b5de54b0ac))
* open markdown file links from conversations ([dd9ec65](https://github.com/felipebz/pipa/commit/dd9ec6533c6a143ecdbc1133677cf03e1f0ba165))
* open the window sized to the screen and remember its size ([341e6f4](https://github.com/felipebz/pipa/commit/341e6f4d4f2f98e80c034209b99b700fe205b9ce))
* plan mode toggle, plan approval card and dividers ([13c57b9](https://github.com/felipebz/pipa/commit/13c57b9348e14836eac3f71df7b63099c10cf6b8))
* preview edit changes before apply ([4c3ee0a](https://github.com/felipebz/pipa/commit/4c3ee0ae3917b7d89df1ea28dab201675e13f2e6))
* record tab traffic with PIPA_RECORD ([a118a36](https://github.com/felipebz/pipa/commit/a118a36957d9630327c5cd3f028eee7db6d88660))
* rename and delete saved conversations ([04eccde](https://github.com/felipebz/pipa/commit/04eccde968fa90aaa1c9ca9193ffd9844fbe7007))
* render inline images in markdown ([df31c83](https://github.com/felipebz/pipa/commit/df31c83d0c0704506ff144b6964941d67bfcf297))
* render mermaid diagrams in markdown ([47ebd72](https://github.com/felipebz/pipa/commit/47ebd72c82b063d82312d07137abb5eb4ffabae6))
* render omp extended markdown blocks ([0c4340d](https://github.com/felipebz/pipa/commit/0c4340dccc827987993064bae65670d243d3198b))
* render omp's container blocks in markdown ([741c97e](https://github.com/felipebz/pipa/commit/741c97e097158c20975414c84cef5e941f9b2c85))
* render svg images in markdown and tool cards ([3e165fd](https://github.com/felipebz/pipa/commit/3e165fd4c0be4ac0110d28467cb2f1e6142339cc))
* reopen the tabs from the last run at start ([eb4b377](https://github.com/felipebz/pipa/commit/eb4b377a65da22032d84c5c7fa1d85795cd93f23))
* restart omp in the same tab when it crashes ([778ed46](https://github.com/felipebz/pipa/commit/778ed4684e32f236d46b82dd34a174b94cad8e79))
* restore subagents of reopened conversations from history ([017bb90](https://github.com/felipebz/pipa/commit/017bb90b2b8684449b3ae22e2fe199e7c9dca57c))
* restrict the page to the app's own resources with a CSP ([1c02b0f](https://github.com/felipebz/pipa/commit/1c02b0fdf9d97a18a3e7b5d7b67b979cee697d8b))
* run each tab under its own omp profile ([762bbad](https://github.com/felipebz/pipa/commit/762bbade663cbc56a6fb7d561899f847bbafd5e1))
* search the text of all saved conversations ([5a589bf](https://github.com/felipebz/pipa/commit/5a589bf0964c3b5f0ad4370584cbeabeb0bc8f8d))
* set a goal and let the agent keep working toward it ([b40a0ac](https://github.com/felipebz/pipa/commit/b40a0ac6021d87da512dc64c251b4b947176d349))
* show a folder's conversations before starting one ([dd1104a](https://github.com/felipebz/pipa/commit/dd1104aadd9bd9ac7a1930501ed60959385ee326))
* show and switch the tool approval mode from the tab header ([e5683c3](https://github.com/felipebz/pipa/commit/e5683c30726b7aa31e84038756bf086f9b1e41ec))
* show bash execution steps in tool cards ([3a592a7](https://github.com/felipebz/pipa/commit/3a592a742b3d9d767d059b43f1ac4725b65f71a0))
* show bash steps without trace ([b7f88c0](https://github.com/felipebz/pipa/commit/b7f88c0fafbd11a949154db2bf613e217f7c5f1d))
* show code blocks and inline code in user messages as code ([16a7903](https://github.com/felipebz/pipa/commit/16a790345f5d3c3a511f2fdb060ded218ad16b4c))
* show each subagent's model, reasoning and rendered task in its panel ([a335f94](https://github.com/felipebz/pipa/commit/a335f941f768c6b5f724c7dc354581f9e097696c))
* show eval execution cells in tool cards ([51c604d](https://github.com/felipebz/pipa/commit/51c604d053f7183a3571a58e10444d6a1b05d74a))
* show extension widgets and titles ([118b38a](https://github.com/felipebz/pipa/commit/118b38aee7f2f07c09566a60fc37854f1e1026f0))
* show find results as a list of files with their passages ([f39fb44](https://github.com/felipebz/pipa/commit/f39fb44c7621d1c952857dc6b00cadff001e3fc6))
* show provider usage and limits in a panel ([cc0326e](https://github.com/felipebz/pipa/commit/cc0326e91010e3e8747d4dff01a84f4c8b533306))
* show requests passed from /btw as their own turn ([9cc068f](https://github.com/felipebz/pipa/commit/9cc068f9c68781423ae38c879671fcd3df1a0883))
* show slash commands with their rendered output ([28d39a9](https://github.com/felipebz/pipa/commit/28d39a9b99e6f6da5eec65b4015eef333801fcd2))
* show that a conversation is opening while omp loads it ([c4a4feb](https://github.com/felipebz/pipa/commit/c4a4febc82aecd47906ab98427eb78e096a00533))
* show the agent's todo list above the composer ([41e5d3b](https://github.com/felipebz/pipa/commit/41e5d3b0630805a359836355ad64154df5f507fd))
* show the session's file changes with diffs ([1528ae1](https://github.com/felipebz/pipa/commit/1528ae1a463a80fac26e0ba4e5095ddb9d39ca26))
* show tool arguments, reads, greps and globs without raw JSON ([335cc1d](https://github.com/felipebz/pipa/commit/335cc1d96ba620136c4c9aea93c3d250f3ea89ca))
* show tool result images ([01b47e4](https://github.com/felipebz/pipa/commit/01b47e4d69906ba8a7aea7173c86ffb8825c48ad))
* show what a tool approval approves inside its dialog ([2011051](https://github.com/felipebz/pipa/commit/2011051678feb650fb0460616137c6fc23511114))
* show when a reply was sent below it ([f8d6928](https://github.com/felipebz/pipa/commit/f8d6928507cac8a19d365a75805f15d69576fdf3))
* sign in and out of provider accounts from settings ([89edf35](https://github.com/felipebz/pipa/commit/89edf352a6ab0ddb114db5269620ea7671bb39e6))
* tag models for subagents with ^ mentions in the composer ([265c2e5](https://github.com/felipebz/pipa/commit/265c2e52372ad3ab1aade9ffd41407a259298c85))
* toggle omp's fast mode from the model picker ([d9eb7c7](https://github.com/felipebz/pipa/commit/d9eb7c7b7125cd4ea476604f45d4ac00c07fef0e))
* update app icon assets ([ea44792](https://github.com/felipebz/pipa/commit/ea44792250e21de16be43f5e5ce6ac09a4c4526a))
* use kite animation for loading states ([d1caafb](https://github.com/felipebz/pipa/commit/d1caafb91baa948739b0369dcb118b8c2439aa69))


### Bug Fixes

* align the find highlight with the matched text ([e5c8fa4](https://github.com/felipebz/pipa/commit/e5c8fa48a5c757de2444762889441eb105ddfbb7))
* answer a request from the keyboard only when it has focus and nothing is over it ([23bf071](https://github.com/felipebz/pipa/commit/23bf071c33fdd53f07ab18a4257e6dff4f1eea35))
* bound the images a reply reads and refuse files that are not regular ([e2e067c](https://github.com/felipebz/pipa/commit/e2e067cab958712c34ab50908d34d4c0d8873ca3))
* bound the mention and preview work of reading a session's first prompt ([b9e51d3](https://github.com/felipebz/pipa/commit/b9e51d30997fc641d79c6fe3c130ada8889df507))
* bound the session lines the entry tree and search put together ([5b45421](https://github.com/felipebz/pipa/commit/5b454218ed04777205ce50387db3c91fc8a57196))
* center the composer prompt marker on the first line ([01cc5ee](https://github.com/felipebz/pipa/commit/01cc5eeab4fda806c284825d0216e88d4e1c095e))
* **changes:** put files down to the agent only when a tool names them or one ran ([ce31682](https://github.com/felipebz/pipa/commit/ce3168276e1d3d9ee0247157818569951c6fe4d3))
* **changes:** recognize multi-file edits and fast tool writes; clearer marks, counts and diff header ([801f484](https://github.com/felipebz/pipa/commit/801f484ed6eb1422b22507598e7bbb1e812ee275))
* check sessions and subagent transcripts against the sessions folder through every link ([7412127](https://github.com/felipebz/pipa/commit/741212734f6adffb5c6ec2a0ff48260e1cc7a738))
* **close:** warn before closing the window loses drafts and other unsent work ([a69d0af](https://github.com/felipebz/pipa/commit/a69d0af34b8e3e85ff885b865adb8d43d86244c5))
* complete the state system: tokens, colour roles, shapes, names, reduced motion and sizes ([0993e31](https://github.com/felipebz/pipa/commit/0993e3103ab9cc09fb33561c36a10d72a7f76a2e))
* **deps:** update github.com/can1357/oh-my-pi/sdk/go/omp-rpc digest to 4e8171d ([d34bf6c](https://github.com/felipebz/pipa/commit/d34bf6c04d3ab7f35c0398da7ba18cd0193322ca))
* **deps:** update github.com/can1357/oh-my-pi/sdk/go/omp-rpc digest to 4e8171d ([21a8b8f](https://github.com/felipebz/pipa/commit/21a8b8ff022099ba55c650298d41e28eacaaa9b6))
* **deps:** update github.com/can1357/oh-my-pi/sdk/go/omp-rpc digest to e3b9534 ([671b2ce](https://github.com/felipebz/pipa/commit/671b2cef839dca10e91629166cac3fda77ac0b6d))
* **deps:** update github.com/can1357/oh-my-pi/sdk/go/omp-rpc digest to e3b9534 ([f36eb77](https://github.com/felipebz/pipa/commit/f36eb77bf60e957ff91bed340847069401e5f5c1))
* **deps:** update module github.com/godbus/dbus/v5 to v5.2.4 ([#21](https://github.com/felipebz/pipa/issues/21)) ([12ab509](https://github.com/felipebz/pipa/commit/12ab5093d268d5c67211837f71aa247da90d6368))
* **deps:** update module golang.org/x/sys to v0.51.0 ([5b1708f](https://github.com/felipebz/pipa/commit/5b1708f77b1d52244f2b38cf13b785ab494242fc))
* **deps:** update module golang.org/x/sys to v0.51.0 ([07a034e](https://github.com/felipebz/pipa/commit/07a034e92054f3ca1ef48898001ad19b52ab62d2))
* expect git's long path in the revert test on Windows ([173dffe](https://github.com/felipebz/pipa/commit/173dffe1121c12b4dce4354dc4fb020b6648a5ea))
* find a search hit's offsets without folding the whole message again ([5b61533](https://github.com/felipebz/pipa/commit/5b615334091d68826828ccc3587f0c866b0b1940))
* give the model, its roles, slash commands and the context actions room to say what they are ([daff918](https://github.com/felipebz/pipa/commit/daff91815457eca0d8f063935ef6b16472e3439c))
* handle Windows paths in the conversation list ([f5acae7](https://github.com/felipebz/pipa/commit/f5acae73a0b3cc1643966160131519214bcdfc85))
* **header:** keep the conversation's name, folder, state and approval in view; move the rest to the more menu by measured room ([3d3a25b](https://github.com/felipebz/pipa/commit/3d3a25b6b680dd59296877ad35b289c6da197776))
* hide console windows on Windows ([8715689](https://github.com/felipebz/pipa/commit/87156897088ca650de16df86a33f46ba7c52937c))
* keep a pending request's answers in view and give the conversation room before panels ([8c3adcd](https://github.com/felipebz/pipa/commit/8c3adcd88bc51cafd9b1d464d35d45a116043e16))
* keep a pending request's title, target and answers in view, or a button that opens it ([8379bac](https://github.com/felipebz/pipa/commit/8379bac7f3b4f86f663ea34c66242d408adc1446))
* keep an ask form to pipa's dialog and the window on pipa ([63e1ca1](https://github.com/felipebz/pipa/commit/63e1ca11487e0a84215916e9b8b9c5b185d0303b))
* keep ask form choices grouped when DOMPurify drops their name ([aeacd59](https://github.com/felipebz/pipa/commit/aeacd5947628c9ee83299469aeeefd5381f46c14))
* keep each tab's composer draft to itself ([844352c](https://github.com/felipebz/pipa/commit/844352c5dd878982131988683013f22f9ace3a07))
* keep git from running commands a repository's own config names until trusted ([d1cd3fe](https://github.com/felipebz/pipa/commit/d1cd3fe1e4ef7a1a4d0c51b29bd821fdd3320d58))
* keep saved tabs that could not be read, and queue an open asked for while a tab opens ([55061b4](https://github.com/felipebz/pipa/commit/55061b4865b9e40475dc155a159e58e665f672d5))
* keep Stop inside a narrow composer ([d439537](https://github.com/felipebz/pipa/commit/d439537dad36318eb83507afb249fdc1eb513d13))
* keep the draft through prompt history and failed sends, and show the steer/queue keys while a reply runs ([fdb8aa5](https://github.com/felipebz/pipa/commit/fdb8aa5947da6fd98beb0292be36e7112bd5d292))
* keep the focus ring of a reply's Copy whole at the message's edge ([b34d2b9](https://github.com/felipebz/pipa/commit/b34d2b912f697eaef961fec6c9751faa1f4a8f0b))
* kill omp's process tree with a Job Object on Windows ([7ea3834](https://github.com/felipebz/pipa/commit/7ea3834808443db1cabda35c849d02646548a073))
* make modals block the page and let Esc close only the top layer ([9201836](https://github.com/felipebz/pipa/commit/9201836481ed0a471c23aba1fd61dacf4ae9ca27))
* make the changes filter, patch buttons, approval menu and start-over labels say what they do ([041961e](https://github.com/felipebz/pipa/commit/041961e6cf9abc61399ba4684fac8256e7795b31))
* make the folder screen and the sidebar search the same way, with show more past a page ([17f74af](https://github.com/felipebz/pipa/commit/17f74afc61c728f505ed092e5c7f1ce8996311d0))
* match fakemodel triggers after omp's system reminder ([3baf624](https://github.com/felipebz/pipa/commit/3baf6248c0e95fa3cb04c3faf38aa62c8ec949f7))
* match gitignore ** patterns in time linear in their segments ([6e69aaa](https://github.com/felipebz/pipa/commit/6e69aaad22e48d1ca5b4b6b9c933b7f1f989060e))
* never show the previous file's diff under the selected one ([8c1cbce](https://github.com/felipebz/pipa/commit/8c1cbce73513094caa8df5c46ca9d6b55a404eed))
* open side panels only when asked and show activity in their chips ([2e3e40e](https://github.com/felipebz/pipa/commit/2e3e40e76b774c905860f68b993d8d5f8fc716f8))
* quote omp's arguments for cmd.exe when it is a batch script ([a4b2551](https://github.com/felipebz/pipa/commit/a4b25510381563cf9c5ffd70d416cd7179bc47aa))
* read session lines like encoding/json, checked by fuzzing ([6b0a6ce](https://github.com/felipebz/pipa/commit/6b0a6ced1e7820588e4b9d6e7d9cf283f3f0d922))
* read the session tree from its file, past omp's transport limit ([b44e3c0](https://github.com/felipebz/pipa/commit/b44e3c0940708e425f79270fa9b18f7f04ea9c65))
* refuse session names whose artifacts folder is not their own ([37a35c3](https://github.com/felipebz/pipa/commit/37a35c33dc9c2b02e005362ab29b9880b5cfcced))
* **requests:** hold the focus in a reviewed request and keep its preview readable ([35f97e7](https://github.com/felipebz/pipa/commit/35f97e7d5fca008e5802db60467439d61b8f58ca))
* **requests:** keep in-progress answers when switching tabs ([31eea2d](https://github.com/felipebz/pipa/commit/31eea2d14327a940788b0f036249ea8e4733ede1))
* resume only a listed session, never a value omp reads as an option ([02723f2](https://github.com/felipebz/pipa/commit/02723f27f94d64115a3a4ada3c5ace8ea3299f90))
* say what to do when omp, git, the conversation list or a copy fails ([88abc13](https://github.com/felipebz/pipa/commit/88abc13161655fa2d2b2759844c234a2f25add20))
* search waits for typing, keeps its bar still and marks matches reliably ([b5ec395](https://github.com/felipebz/pipa/commit/b5ec395d11636428ceaa4211f2b3315bcf16827e))
* send inject on every side question, so omp's btw.inject default never applies ([b72b2f0](https://github.com/felipebz/pipa/commit/b72b2f07cce9d0752452e26abbb47312aa5914d4))
* send typing in the transcript to the composer ([bdb8121](https://github.com/felipebz/pipa/commit/bdb81213538322364d1c93d1a4c1324b37e012b2))
* set Linux application id for desktop matching ([63f13a0](https://github.com/felipebz/pipa/commit/63f13a0e9282e4da22868402c588c64dac56f825))
* settle the tab after a slash command the agent does not run ([2b56d8a](https://github.com/felipebz/pipa/commit/2b56d8a0383785ef2f7ca557aa55588888eb086d))
* show one state per conversation and stop showing work while a request waits for you ([42683b5](https://github.com/felipebz/pipa/commit/42683b54a2f23b606882fdbf922c544ed5da545f))
* show the working indicator while the reply only reasons ([68003dd](https://github.com/felipebz/pipa/commit/68003ddbd292849eb52f7ba1835ddd3b517cbf46))
* split AppImage path lists on ':' on every OS ([5c56943](https://github.com/felipebz/pipa/commit/5c569436e8761fa75c2141f1f618df7f5fa1669d))
* translate the code block header ([c242374](https://github.com/felipebz/pipa/commit/c242374fcad5e5ddea289749a77f05a86014e707))
* **ui:** composer history multiline, close-tab recovery note, search focus per tab ([0653281](https://github.com/felipebz/pipa/commit/0653281c1e4a4c1d3e31e408744df68b3913175e))
* **ui:** translate approval options and keep the changes panel headers from overlapping ([e2f52bb](https://github.com/felipebz/pipa/commit/e2f52bb16a40c7c7fda01c680d261fad3b787a22))
* write pipa's state, tabs, session cache and recordings for the user only ([1a22461](https://github.com/felipebz/pipa/commit/1a22461e4b692fe9920f6444519735f6b20f8ea9))


### Performance Improvements

* keep long conversations fast to open, scroll and stream ([bdae8bc](https://github.com/felipebz/pipa/commit/bdae8bcabe34aeeb7e8b481614738bdb4288caa9))
* watch the sessions folders and reread only changed files ([dbdf037](https://github.com/felipebz/pipa/commit/dbdf03779adbdc2d04b401a9e1f9ff3c2a7102a0))
