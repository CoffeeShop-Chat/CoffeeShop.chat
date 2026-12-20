// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { BanAppeal } from "@/components/BanAppeal";
import BanAppealsQueue from "@/components/admin/BanAppealsQueue";
import { AgeVerification } from "@/components/AgeVerification";
import ReportQueue from "@/components/admin/ReportQueue";
import { PilotPanel } from "@/components/admin/PilotPanel";
import { ObservationPanel } from "@/components/admin/ObservationPanel";
import AdminPanel from "@/pages/admin";
import { DeadlineAlerts } from "@/components/admin/ReviewDeadlines";
import ModerationPanel from "@/components/admin/ModerationPanel";
import ModeratorAccountability from "@/components/admin/ModeratorAccountability";
import { ChatWindow } from "@/components/chat/ChatWindow";

const { api, socket, me } = vi.hoisted(() => ({
  api: vi.fn(),
  socket: {
    isConnected: true, sendMessage: vi.fn(), onSignal: vi.fn(),
    onMessage: vi.fn(), onMessageSent: vi.fn(),
  },
  me: {id:"me", username:"self"},
}));
vi.mock("@/lib/queryClient", () => ({apiRequest: api, setAdminCsrfTokenGetter: vi.fn(), setAdminCsrfTokenRefresher: vi.fn()}));
vi.mock("@/contexts/UserContext", () => ({useUser: () => ({user:me,authReady:true})}));
vi.mock("@/contexts/WebSocketContext", () => ({useWebSocket: () => socket}));
vi.mock("@/components/clickable-star-rating", () => ({ClickableStarRating: () => null}));
vi.mock("@/components/friends/AddFriend", () => ({AddFriend: () => null}));
vi.mock("@/components/chat/voiceNote/VoiceNoteComposerButton", () => ({VoiceNoteComposerButton: () => null}));

let root: Root;
let container: HTMLElement;
let client: QueryClient;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  client = new QueryClient({defaultOptions:{queries:{retry:false}, mutations:{retry:false}}});
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  client.clear();
  vi.unstubAllGlobals();
});

async function render(element: React.ReactElement) {
  await act(async () => root.render(React.createElement(QueryClientProvider,{client},element)));
  await act(async () => { await new Promise(resolve => setTimeout(resolve,15)); });
}
const button = (text:string) => [...container.querySelectorAll("button")].find(b=>b.textContent?.includes(text));

it("opens an old post directly, with emergency changes hidden from ordinary moderators", async () => {
  const oldest = {id:"post-id",kind:"post",priority:"standard",opened:new Date().toISOString(),confirmedCount:2};
  api.mockResolvedValue({json: async () => ({
    counts:{pending:21, urgent:1, high:0, opened:2, closed:1}, oldest,
    items:[{...oldest, id:"auto-id",kind:"auto",priority:"urgent"}],
    flagQuality:{confirmed:3,falsePositives:1,unassessed:12},
    pauses:[{feature:"posts",until:null}],mailEnabled:false,reviewEnabled:false,
  })});
  const detail = vi.fn(async () => Response.json([]));
  vi.stubGlobal("fetch",detail);
  await render(React.createElement(ModerationPanel,{canPause:false}));
  expect(container.textContent).toContain("Automatic flag");
  expect(container.textContent).toContain("2 confirmed cases · 90 days");
  expect(button("Pause")).toBeUndefined();
  expect(container.textContent).toContain("Precision was 75.0% across 4 assessed cases");
  await act(async () => button("Oldest")!.click());
  expect(container.textContent).toContain("Assess this report on its own evidence");
  expect(detail).toHaveBeenCalledWith(expect.stringContaining("/api/admin/post-reports?status=pending&limit=20&offset=0&id=post-id"),expect.anything());
  await act(async () => button("Back to queue")!.click());
  expect(container.textContent).toContain("Automatic flag");
});

it("offers dismissal or human confirmation for a hold without substituting a warning", async () => {
  vi.stubGlobal("fetch",vi.fn(async () => ({ok:true,json:async () => [{
    id:"held",reportedUserId:"abc",contextType:"auto",reasons:["safety: age_disclosure"],
    reportTimestamp:new Date().toISOString(),status:"pending",reporter:{username:"SupportBot"},
    reportedUser:{username:"Alex",averageRating:0},
  }]})));
  await render(React.createElement(ReportQueue,{reportId:"held"}));
  expect(container.textContent).toContain("Access paused pending an age review");
  expect(button("Dismiss and release")).toBeDefined();
  expect(button("Ban User")).toBeDefined();
  expect(button("Warn")).toBeUndefined();
  expect(button("Restrict 72h")).toBeUndefined();
  expect(button("Request 18+ verification")).toBeUndefined();
});

it("keeps a checked message visible after No and removes a rejected optimistic send", async () => {
  const message = {id:"msg",senderId:"other",receiverId:"me",messageType:"text",
    content:"Fuck you!",createdAt:new Date().toISOString(),safetyPrompt:"language"};
  api.mockImplementation(async (_method:string,url:string) => ({
    json:async () => url.endsWith("/interests") ? [] : url === "/api/messages/other" ? [message] :
      {id:"other",username:"Sam",lastActive:new Date().toISOString()},
  }));
  await render(React.createElement(ChatWindow,{userId:"other",onBack:vi.fn()}));
  expect(container.textContent).toContain("Do you want to block Sam?");
  await act(async () => button("No")!.click());
  expect(api).toHaveBeenCalledWith("POST","/api/messages/msg/dismiss-prompt");
  expect(container.textContent).not.toContain("Do you want to block");
  expect(container.textContent).toContain("Fuck you!");
  await act(async () => socket.onMessage.mock.calls[0][0]({
    ...message,id:"after-stop",createdAt:new Date(Date.now()+1000).toISOString(),safetyPrompt:"boundary",
  }));
  expect(container.textContent).toContain("Do you want to block Sam?");
  const input = container.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input,"test draft");
    input.dispatchEvent(new Event("input",{bubbles:true}));
  });
  const send = container.querySelector<HTMLButtonElement>('button[title="Send message"]')!;
  await act(async () => send.click());
  const [receiverId,,clientId] = socket.sendMessage.mock.calls[0];
  expect(container.textContent).toContain("test draft");
  await act(async () => socket.onSignal.mock.calls[0][0]({
    type:"error",message:"this user doesn't accept direct message",clientId,receiverId,
  }));
  expect(container.textContent).toContain("this user doesn't accept direct message");
  expect(container.textContent).not.toContain("test draft");
});

it("offers an independent optional label after viewing evidence and clears it on cancellation", async () => {
  const report = {
    id:"case",reportedUserId:"abc",contextType:"conversation",reasons:["Spam"],
    reportTimestamp:new Date().toISOString(),status:"pending",reporter:{username:"Sam"},
    reportedUser:{username:"Alex",averageRating:0},
  };
  vi.stubGlobal("fetch",vi.fn(async (url:string) => Response.json(url.endsWith("/evidence") ? {
    evidence:[{id:"e1",senderId:"abc",content:"fictional text",messageCreatedAt:report.reportTimestamp}],
  } : [report])));
  api.mockImplementation(async () => Response.json({mode:"enabled"}));
  await render(React.createElement(ReportQueue,{reportId:report.id}));
  const open = async () => {
    await act(async () => button("Dismiss")!.click());
    await act(async () => { await new Promise(resolve => setTimeout(resolve,20)); });
  };
  const dialogButton = (name:string) => [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')]
    .find(b=>b.textContent===name)!;
  const select = (index:number) => document.querySelectorAll<HTMLSelectElement>('[role="alertdialog"] fieldset select')[index];
  const choose = (index:number, value:string) => act(async () => {
    const target=select(index);
    target.value=value;
    target.dispatchEvent(new Event("change",{bubbles:true}));
  });
  await open();
  expect(select(0)).toBeUndefined();
  await act(async () => dialogButton("Cancel").click());
  await act(async () => button("View conversation evidence")!.click());
  await open();
  expect(select(0).value).toBe("");
  await choose(0,"threat");
  await act(async () => dialogButton("Cancel").click());
  await open();
  expect(select(0).value).toBe("");
  await choose(0,"clear");
  await choose(1,"Banglish");
  await act(async () => dialogButton("Dismiss").click());
  expect(api).toHaveBeenCalledWith("PATCH","/api/admin/reports/case/action",expect.objectContaining({
    action:"dismiss",observation:{judgment:"clear",language:"Banglish"},
  }));
});

it("displays exact agreement and separate abstentions and labels without a zero denominator", async () => {
  const counts = {agreed:1,compared:2,abstained:1,missed:0,overflagged:1,differentIssue:0};
  api.mockImplementation(async () => Response.json({mode:"enabled",stats:{
    model:"local:1",version:"context-v1",completed:3,queued:0,failed:1,skipped:2,humanUncertain:0,
    overall:counts, categories:[{...counts,category:"clear"}],
    languages:[{...counts,language:"English",abstained:0},{...counts,language:"Bengali",agreed:0,compared:0,overflagged:0}],
    disagreements:[{judgment:"clear",prediction:"age",count:1}],
  }}));
  await render(React.createElement(ObservationPanel));
  expect(container.textContent).toContain("50.0% agreement across 2 cases");
  expect(container.textContent).toContain("Some comparisons failed");
  expect(container.textContent).toContain("Model chose Current underage self-disclosure (1)");
  expect(container.textContent).toContain("Bengali");
  expect(container.textContent).not.toMatch(/NaN|Infinity/);
});


it("requires blind pilot labels even when scanning is stopped", async () => {
  const report = {
    id:"pilot",reportedUserId:"abc",contextType:"pilot",reasons:["Context review"],
    reportTimestamp:new Date().toISOString(),status:"pending",reporter:{username:"SupportBot"},
    reportedUser:{username:"Alex",averageRating:0},
  };
  vi.stubGlobal("fetch",vi.fn(async (url:string) => Response.json(url.endsWith("/evidence") ? {
    evidence:[{id:"e",senderId:"abc",content:"fictional text",messageCreatedAt:report.reportTimestamp}],
  } : [report])));
  api.mockImplementation(async () => Response.json({mode:"off"}));
  await render(React.createElement(ReportQueue,{reportId:report.id}));
  expect(button("Second review")).toBeTruthy();
  await act(async () => button("View conversation evidence")!.click());
  await act(async () => button("Dismiss")!.click());
  const dialog=document.querySelector('[role="alertdialog"]')!;
  const submit=[...dialog.querySelectorAll("button")].find(b=>b.textContent==="Dismiss")!;
  expect(submit.disabled).toBe(true);
  expect(dialog.textContent).not.toContain("automatic flag");
  const selects=dialog.querySelectorAll("select");
  await act(async () => {
    selects[0].value="protective";
    selects[0].dispatchEvent(new Event("change",{bubbles:true}));
    selects[1].value="Bengali";
    selects[1].dispatchEvent(new Event("change",{bubbles:true}));
  });
  expect(submit.disabled).toBe(false);
  await act(async () => submit.click());
  expect(api).toHaveBeenCalledWith("PATCH","/api/admin/reports/pilot/action",expect.objectContaining({
    action:"dismiss",feedback:{category:"protective",language:"Bengali"},
  }));
});

it("separates pilot flags, misses and abstentions by release and language and requires confirmation", async () => {
  const release={model:"test:2",version:"v2"};
  api.mockImplementation(async () => Response.json({mode:"ready",release,jobs:{finished:6},pending:0,
    history:[{...release,buckets:[
      {language:"Bengali",category:"banter",prediction:"harassment",count:3},
      {language:"Banglish",category:"threat",prediction:"uncertain",count:2},
      {language:"Bengali",category:"uncertain",prediction:"threat",count:1},
    ]}]}));
  await render(React.createElement(PilotPanel));
  const totals=()=>[...container.querySelectorAll("tbody tr:first-child td")].map(c=>Number(c.textContent));
  expect(totals()).toEqual([3,0,3,0,2,2,2,1]);
  await act(async () => {
    const lang=container.querySelector("select")!;
    lang.value="Banglish";
    lang.dispatchEvent(new Event("change",{bubbles:true}));
  });
  expect(totals()).toEqual([0,0,0,0,2,2,2,0]);
  await act(async () => button("Review activation")!.click());
  expect(api).toHaveBeenCalledTimes(1);
  await act(async () => button("Start pilot")!.click());
  expect(api).toHaveBeenCalledWith("PUT","/api/admin/moderation/pilot",{release});
});

it("keeps reporting available while paused and allows closing the conversation", async () => {
  const onBack = vi.fn();
  api.mockImplementation(async (_method:string,url:string) => ({
    json:async () => url.endsWith("/contact") ? {paused:true} :
      url.endsWith("/interests") || url === "/api/messages/other" ? [] :
      {id:"other",username:"Sam",lastActive:new Date().toISOString()},
  }));
  await render(React.createElement(ChatWindow,{userId:"other",onBack}));
  expect(container.textContent).toContain("Conversation paused");
  expect(container.querySelector("input")?.disabled).toBe(true);
  expect(button("Report concern")?.disabled).toBe(false);
  await act(async () => button("Close chat")!.click());
  expect(onBack).toHaveBeenCalledOnce();
  expect(socket.sendMessage).not.toHaveBeenCalled();
});

it("does not create an age session until the user confirms, and removes the link after a decision", async () => {
  api.mockResolvedValueOnce(Response.json({check:{canStart:true,message:"Review requested"}}))
    .mockResolvedValueOnce(Response.json({check:{canRefresh:true,message:"Pending"},url:"https://test.veriff.me/check"}))
    .mockResolvedValueOnce(Response.json({check:{message:"Awaiting moderator"}}));
  await render(React.createElement(AgeVerification));
  expect(api).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain("manual review");
  await act(async () => button("Create my Veriff link")!.click());
  expect(api).toHaveBeenCalledWith("POST","/api/age-verification/start",{continueToProvider:true});
  expect(container.querySelector("a")?.rel).toContain("noreferrer");
  await act(async () => button("Check result")!.click());
  expect(container.querySelector("a")).toBeNull();
  expect(container.textContent).toContain("Awaiting moderator");
});

it("requests proof only after the moderator confirms credible evidence", async () => {
  vi.stubGlobal("fetch",vi.fn(async () => Response.json([{
    id:"age",reportedUserId:"abc",contextType:"conversation",reasons:["Suspected underage account"],
    reportTimestamp:new Date().toISOString(),status:"pending",reporter:{username:"Robin"},
    reportedUser:{username:"Alex",averageRating:0},canRequestAgeCheck:true,
  }])));
  await render(React.createElement(ReportQueue,{reportId:"age"}));
  const confirm = vi.spyOn(window,"confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  try {
    await act(async () => button("Request 18+ verification")!.click());
    expect(api).not.toHaveBeenCalled();
    api.mockResolvedValueOnce(Response.json({success:true}));
    await act(async () => button("Request 18+ verification")!.click());
    expect(api).toHaveBeenCalledWith("POST","/api/admin/reports/age/age-verification",{
      action:"request",reviewedAgeEvidence:true,
    });
  } finally {
    confirm.mockRestore();
  }
});

it("explains a possible evasion link and requires confirmation plus separate evidence before a ban", async () => {
  const now = new Date().toISOString();
  vi.stubGlobal("fetch",vi.fn(async () => Response.json([{
    id:"evade",reportedUserId:"abc",contextType:"auto",reasons:["Possible ban evasion"],
    reportTimestamp:now,status:"pending",reporter:{username:"SupportBot"},
    reportedUser:{username:"Alex",averageRating:0},
    evasion:{username:"OldName",bannedAt:now,limitUntil:new Date(Date.now()+60000).toISOString()},
  }])));
  await render(React.createElement(ReportQueue,{reportId:"evade"}));
  expect(container.textContent).toContain("OldName");
  expect(container.textContent).toContain("Devices and networks can be shared");
  expect(button("View conversation evidence")).toBeUndefined();
  expect(button("Request 18+ verification")).toBeUndefined();
  expect(button("Dismiss and release")).toBeDefined();
  await act(async () => button("Ban User")!.click());
  const dialog = document.querySelector('[role="alertdialog"]')!;
  const submit = [...dialog.querySelectorAll("button")].find(b=>b.textContent==="Ban User")!;
  expect(submit.disabled).toBe(true);
  await act(async () => {
    const select = dialog.querySelector("select")!;
    select.value="confirmed";
    select.dispatchEvent(new Event("change",{bubbles:true}));
  });
  expect(submit.disabled).toBe(true);
  await act(async () => {
    const notes=dialog.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(notes,"Reviewed independent evidence");
    notes.dispatchEvent(new Event("input",{bubbles:true}));
  });
  expect(submit.disabled).toBe(false);
});

it("keeps separate exchanges behind audited views and an explicit contact review decision", async () => {
  const now = new Date().toISOString();
  const report = {
    id:"contact",reportedUserId:"abc",contextType:"conversation",reasons:["Inappropriate contact with minors"],
    reportTimestamp:now,status:"pending",reporter:{username:"Robin"},
    reportedUser:{username:"Alex",averageRating:0},
  };
  const evidence = (content:string) => ({evidence:[{id:"msg",senderId:"abc",content,messageCreatedAt:now}]});
  vi.stubGlobal("fetch",vi.fn(async (url:string)=>Response.json(url.endsWith("/evidence") ? evidence("First exchange") : [report])));
  api.mockImplementation(async (method:string,url:string) => Response.json(
    method==="POST" ? {until:now} : url.endsWith("/evidence") ? evidence("Second exchange") :
    {conversations:2,ageQuestions:3,limitedUntil:null,used:false,related:[{id:"second",opened:now,automatic:true,used:false}]}
  ));
  await render(React.createElement(ReportQueue,{reportId:report.id}));
  expect(button("Compare conversations")).toBeUndefined();
  await act(async()=>button("View conversation evidence")!.click());
  await act(async()=>button("Compare conversations")!.click());
  expect(container.textContent).toContain("2 distinct conversations");
  expect(container.textContent).toContain("3 distinct accounts");
  expect(container.textContent).not.toContain("Second exchange");
  await act(async()=>button("Automatic flag")!.click());
  expect(api).toHaveBeenCalledWith("GET","/api/admin/reports/second/evidence");
  expect(container.textContent).toContain("First exchange");
  expect(container.textContent).toContain("Second exchange");
  expect(button("Limit new contact")!.disabled).toBe(true);
  await act(async()=>container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  await act(async()=>button("Limit new contact")!.click());
  expect(api).toHaveBeenCalledWith("POST","/api/admin/reports/contact/contact-review",{
    otherId:"second",confirmedSeparateConcerns:true,
  });
  expect(button("Limit new contact")).toBeUndefined();
  expect(container.textContent).toContain("New contact and posting limited");
  await act(async()=>button("Hide conversation evidence")!.click());
  expect(container.textContent).not.toContain("Second exchange");
});

it("filters the entire moderation queue by deadline and opens the matching report",async()=>{
  const opened=new Date(Date.now()-86400000*6).toISOString();
  const dueAt=new Date(Date.now()-86400000).toISOString();
  api.mockImplementation(async (_method:string,url:string)=>Response.json({
    counts:{pending:27,urgent:0,high:0,overdue:1,soon:2,opened:0,closed:0},
    oldest:null, flagQuality:null, pauses:[], mailEnabled:false, reviewEnabled:false,
    items:url.includes("deadline=overdue")?[{id:"late-post",kind:"post",opened,dueAt,deadline:"overdue",priority:"standard"}]:[],
  }));
  const detail=vi.fn(async()=>Response.json([]));
  vi.stubGlobal("fetch",detail);
  await render(React.createElement(ModerationPanel,{canPause:false}));
  expect(button("Next")).toBeDefined();
  await act(async()=>button("Overdue · 1")!.click());
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,20));});
  expect(api).toHaveBeenCalledWith("GET","/api/admin/moderation?offset=0&deadline=overdue");
  expect(button("Next")).toBeUndefined();
  expect(button("Overdue · 1")!.getAttribute("aria-pressed")).toBe("true");
  expect(container.querySelector('time[datetime="'+dueAt+'"]')).toBeTruthy();
  await act(async()=>button("late-p")!.click());
  expect(detail).toHaveBeenCalledWith(expect.stringContaining("/api/admin/post-reports?status=pending&limit=20&offset=0&id=late-post"),expect.anything());
});

it("opens an account timeline on demand, loads earlier events, and separates enforcement",async()=>{
  const now=new Date().toISOString();
  const report={id:"case",reportedUserId:"person",contextType:"conversation",reasons:["Spam"],
    reportTimestamp:now,status:"pending",reporter:{username:"Robin"},reportedUser:{username:"Alex",averageRating:0}};
  vi.stubGlobal("fetch",vi.fn(async()=>Response.json([report])));
  const page = (event:string,next:string|null=null)=>Response.json({
    current:{banned:false,paused:false,restrictedUntil:null},
    confirmedCount:2,
    events:[{key:event,at:now,event,caseId:"case",category:"Conversation",status:"dismissed",automatic:false}],next,
  });
  api.mockImplementation(async (_method:string,url:string)=>url.includes("scope=actions")?page("warn"):url.includes("cursor=")?page("opened"):page("dismissed","older|event"));
  await render(React.createElement(ReportQueue,{reportId:"case"}));
  expect(api).not.toHaveBeenCalled();
  const click=async (name:string)=>{
    const btn=[...document.querySelectorAll("button")].find(b=>b.textContent?.includes(name))!;
    await act(async()=>btn.click());
    await act(async()=>{await new Promise(resolve=>setTimeout(resolve,20));});
  };
  await click("Risk timeline");
  expect(api).toHaveBeenCalledWith("GET","/api/admin/users/person/risk-timeline?scope=all");
  const dialog=document.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain("Report dismissed");
  expect(dialog.textContent).toContain("No active moderation restrictions");
  expect(dialog.textContent).toContain("2 confirmed cases in the last 90 days");
  expect(dialog.textContent).not.toContain("Robin");
  await click("Load older events");
  expect(api).toHaveBeenCalledWith("GET","/api/admin/users/person/risk-timeline?scope=all&cursor=older%7Cevent");
  expect(dialog.textContent).toContain("Report opened");
  api.mockImplementationOnce(async()=>Response.json({
    current:{banned:false,paused:false,restrictedUntil:null},
    events:[{key:"single",at:now,event:"opened",caseId:"case",category:"Conversation",status:"pending",
      priority:"urgent",deadline:"overdue",dueAt:now,automatic:false}],next:null,
  }));
  await click("Case history");
  expect(api).toHaveBeenCalledWith("GET","/api/admin/users/person/risk-timeline?scope=all&caseId=case");
  expect(dialog.textContent).toContain("Overdue");
  expect(dialog.textContent).toContain("urgent priority");
  expect(dialog.textContent).not.toContain("Report dismissed");
  await click("Back to timeline");
  expect(dialog.textContent).toContain("Report dismissed");
  expect(dialog.textContent).toContain("Report opened");
  expect(document.activeElement?.textContent).toContain("Case history");
  expect(api).toHaveBeenCalledTimes(3);
  await click("Actions");
  expect(dialog.textContent).toContain("Warning issued");
  expect(dialog.textContent).not.toContain("Report dismissed");
  await click("Current case");
  expect(api).toHaveBeenLastCalledWith("GET","/api/admin/users/person/risk-timeline?scope=all&caseId=case");
  await click("Back to timeline");
  expect(dialog.textContent).toContain("Warning issued");
  expect(document.activeElement?.textContent).toBe("Current case");
  api.mockResolvedValueOnce(Response.json({
    current:{banned:false,paused:false,restrictedUntil:null},confirmedCount:1,next:null,
    events:[{key:"confirmed",at:now,event:"reviewed",caseId:"post",confirmedAction:"delete_post",category:"Post"}],
  }));
  await click("Confirmed");
  expect(api).toHaveBeenLastCalledWith("GET","/api/admin/users/person/risk-timeline?scope=confirmed");
  expect(dialog.textContent).toContain("1 confirmed case in the last 90 days");
  expect(dialog.textContent).toContain("Confirmed · Post removed");
  expect(dialog.textContent).not.toContain("Report dismissed");
});

it("opens the overdue queue from another admin tab without polling a second queue on Moderation", async () => {
  vi.stubGlobal("fetch",vi.fn(async (url:string) => {
    if(url==="/api/admin/check-auth") return Response.json({isAdmin:true,admin:{role:"moderator"}});
    if(url==="/api/admin/csrf-token") return Response.json({token:"stub"});
    return Response.json([]);
  }));
  const counts = {pending:27,urgent:1,high:0,overdue:3,soon:2,opened:0,closed:0};
  const endpoint="/api/admin/moderation/deadlines";
  api.mockImplementation(async (_method:string,url:string)=>Response.json(
    url===endpoint ? {overdue:3,soon:2} : {counts,oldest:null,items:[],pauses:[],mailEnabled:false,reviewEnabled:false}
  ));
  await render(React.createElement(AdminPanel));
  expect(button("Moderator accountability")).toBeUndefined();
  expect(api).not.toHaveBeenCalledWith("GET",endpoint);
  const reports=button("User Reports")!;
  await act(async()=>reports.dispatchEvent(new MouseEvent("mousedown",{button:0,bubbles:true})));
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,25));});
  expect(api).toHaveBeenCalledWith("GET",endpoint);
  expect(container.querySelector('aside[aria-label="Moderation deadlines"]')?.textContent).toContain("Due soon · 2");
  await act(async()=>button("Overdue · 3")!.click());
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,25));});
  expect(api).toHaveBeenCalledWith("GET","/api/admin/moderation?offset=0&deadline=overdue");
  expect(button("Overdue · 3")?.getAttribute("aria-pressed")).toBe("true");
  expect(container.querySelector('aside[aria-label="Moderation deadlines"]')).toBeNull();
});

it("distinguishes a deadline check failure from an empty queue and clears resolved alerts",async()=>{
  const onOpen=vi.fn();
  api.mockRejectedValueOnce(Error("offline"))
     .mockResolvedValueOnce(Response.json({overdue:0,soon:4}))
     .mockResolvedValueOnce(Response.json({overdue:0,soon:0}));
  await render(React.createElement(DeadlineAlerts,{onOpen}));
  expect(container.textContent).toContain("Review deadlines unavailable");
  await act(async()=>button("Retry")!.click());
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,20));});
  expect(button("Overdue")).toBeUndefined();
  await act(async()=>button("Due soon · 4")!.click());
  expect(onOpen).toHaveBeenCalledWith("soon");
  await act(async()=>{await client.refetchQueries();});
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,20));});
  expect(container.textContent).toBe("");
});

it("claims, hands off and reviews staff activity without opening chat evidence", async () => {
  const free={owner:null,mine:false,until:null,secondReview:false,requestedByMe:false,canEscalate:true};
  const report={id:"target",reportedUserId:"person",contextType:"conversation",reasons:["Spam"],work:free,
    reportTimestamp:new Date().toISOString(),status:"pending",reporter:{username:"Robin"},reportedUser:{username:"Alex",averageRating:0}};
  vi.stubGlobal("fetch",vi.fn(async()=>Response.json([report])));
  vi.stubGlobal("confirm",vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true));
  const reload=vi.fn();
  api.mockImplementation(async(_method:string,url:string,data?:{action:string})=>{
    if(url.endsWith("/activity"))return Response.json({events:[{actor:"Staff B",event:"Claimed case",at:report.reportTimestamp}]});
    if(data?.action==="escalate")return Response.json({work:{...free,secondReview:true,requestedByMe:true}});
    return Response.json({work:{...free,mine:true,owner:"Staff A",until:new Date(Date.now()+1800000).toISOString()}});
  });
  await render(React.createElement(ReportQueue,{reportId:"target",onWorkChanged:reload}));
  expect(api).not.toHaveBeenCalled();
  const click=async(name:string)=>{
    await act(async()=>button(name)!.click());
    await act(async()=>{await new Promise(resolve=>setTimeout(resolve,20));});
  };
  await click("Claim for 30 min");
  expect(api).toHaveBeenCalledWith("POST","/api/admin/moderation/user/target/work",{action:"claim"});
  expect(button("Renew for 30 min")).toBeDefined();
  expect(button("Release case")).toBeDefined();
  await click("Request second review");
  expect(reload).toHaveBeenCalledTimes(1);
  await click("Request second review");
  expect(reload).toHaveBeenCalledTimes(2);
  expect(container.textContent).toContain("Waiting for a different moderator");
  expect(button("Ban User")).toBeUndefined();
  expect(button("Dismiss")).toBeUndefined();
  expect(button("Claim for 30 min")).toBeUndefined();
  await click("Case activity");
  expect(container.textContent).toContain("Staff B");
  expect(api).toHaveBeenLastCalledWith("GET","/api/admin/moderation/user/target/activity");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("refreshes visible ownership without loading private case contents again",async()=>{
  const work={owner:"Staff A",mine:false,until:new Date(Date.now()+10000).toISOString(),secondReview:false,requestedByMe:false,canEscalate:true};
  const report={id:"target",reportedUserId:"person",contextType:"profile",reasons:["Spam"],work,
    reportTimestamp:new Date().toISOString(),status:"pending",reporter:{username:"Robin"},reportedUser:{username:"Alex",averageRating:0}};
  vi.stubGlobal("fetch",vi.fn(async()=>Response.json([report])));
  api.mockResolvedValueOnce(Response.json([{id:"target",work:{...work,owner:null,until:null}}]));
  await render(React.createElement(ReportQueue,{reportId:"target"}));
  expect(container.textContent).toContain("Claimed by Staff A");
  expect(button("Ban User")).toBeUndefined();
  await act(async()=>{document.dispatchEvent(new Event("visibilitychange"));});
  expect(api).toHaveBeenCalledWith("GET","/api/admin/moderation/user/work?ids=target");
  expect(button("Claim for 30 min")).toBeDefined();
  expect(button("Dismiss")).toBeDefined();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("offers one eligible appeal and replaces the form with pending status",async()=>{
  api.mockResolvedValueOnce(Response.json({ban:{policy:"standard",status:"available",version:"one",expiresAt:null}}))
    .mockResolvedValueOnce(Response.json({status:"pending"}));
  await render(React.createElement(BanAppeal));
  expect(button("Submit appeal")!.disabled).toBe(true);
  const input=container.querySelector("textarea")!;
  const statement="Please check this report again.";
  await act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(input,statement);
    input.dispatchEvent(new Event("input",{bubbles:true}));
  });
  await act(async()=>button("Submit appeal")!.click());
  expect(api).toHaveBeenLastCalledWith("POST","/api/ban-appeal",{version:"one",statement});
  expect(container.querySelector("textarea")).toBeNull();
  expect(container.textContent).toContain("waiting for a moderator");
});

it("shows the policy exclusion without an appeal form for child safety bans",async()=>{
  api.mockResolvedValueOnce(Response.json({ban:{policy:"child_safety",status:"available",version:"one"}}));
  await render(React.createElement(BanAppeal));
  expect(container.textContent).toContain("not eligible");
  expect(container.querySelector("textarea")).toBeNull();
});

it("loads an appeal on demand and requires both checks before a solo decision",async()=>{
  const row={id:"case",username:"Alex",submittedAt:new Date().toISOString(),expiresAt:null};
  const path="/api/admin/ban-appeals";
  api.mockResolvedValueOnce(Response.json({items:[row],more:false}))
    .mockResolvedValueOnce(Response.json({...row,reason:"Staff reason",statement:"Private appeal",userId:"abc",bannedAt:row.submittedAt,review:"solo"}))
    .mockResolvedValueOnce(Response.json({outcome:"lifted"}))
    .mockResolvedValueOnce(Response.json({items:[],more:false}));
  vi.stubGlobal("confirm",vi.fn(()=>true));
  await render(React.createElement(BanAppealsQueue));
  expect(container.textContent).not.toContain("Private appeal");
  await act(async()=>button("Alex")!.click());
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,25));});
  expect(container.textContent).toContain("Private appeal");
  expect(button("Lift ban")!.disabled).toBe(true);
  const checks=container.querySelectorAll<HTMLInputElement>("input[type=checkbox]");
  await act(async()=>checks[0].click());
  expect(button("Lift ban")!.disabled).toBe(true);
  await act(async()=>checks[1].click());
  await act(async()=>button("Lift ban")!.click());
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,25));});
  expect(api).toHaveBeenCalledWith("POST",path+"/case/decision",{outcome:"lifted",confirmReview:true,solo:true});
  expect(container.textContent).toContain("Ban lifted");
  expect(container.textContent).not.toContain("Private appeal");
});

it("shows the suggested penalty and requires a reason before selecting a different one", async () => {
  const report = {
    id:"routine",reportedUserId:"abc",contextType:"profile",reasons:["Spam"],
    reportTimestamp:new Date().toISOString(),status:"pending",reporter:{username:"Robin"},
    reportedUser:{username:"Alex",averageRating:0},
    guidance:{category:"Spam",prior:2,recommended:"suspend_user"},
  };
  vi.stubGlobal("fetch",vi.fn(async()=>Response.json([report])));
  api.mockResolvedValue(Response.json({success:true}));
  const resolved=vi.fn();
  await render(React.createElement(ReportQueue,{reportId:report.id,onResolved:resolved}));
  expect(container.textContent).toContain("Suggested if confirmed · 7-day suspension");
  expect(container.textContent).toContain("Spam · 2 prior confirmed cases in 90 days");
  const confirm = (label:string) => [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')]
    .find(b=>b.textContent===label)!;
  await act(async()=>button("Suspend 7 days")!.click());
  expect(confirm("Suspend 7 days").disabled).toBe(false);
  expect(api).not.toHaveBeenCalled();
  await act(async()=>confirm("Cancel").click());
  await act(async()=>button("Warn")!.click());
  expect(confirm("Warn User").disabled).toBe(true);
  expect(document.querySelector('[role="alertdialog"]')!.textContent).toContain("Why choose a different action?");
  await act(async()=>{
    const notes=document.querySelector<HTMLTextAreaElement>('[role="alertdialog"] textarea')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(notes,"Isolated low severity");
    notes.dispatchEvent(new Event("input",{bubbles:true}));
  });
  await act(async()=>confirm("Warn User").click());
  expect(api).toHaveBeenCalledWith("PATCH","/api/admin/reports/routine/action",expect.objectContaining({
    action:"warn_user",adminNotes:"Isolated low severity",expectedGuidance:"Spam/2/suspend_user",
  }));
  expect(resolved).toHaveBeenCalledOnce();
});

it("shows immediate child-safety review and keeps routine suspensions out of the safety flow",async()=>{
  vi.stubGlobal("fetch",vi.fn(async()=>Response.json([{
    id:"safety",reportedUserId:"abc",contextType:"auto",reasons:["safety: exploitation"],
    reportTimestamp:new Date().toISOString(),status:"pending",reporter:{username:"SupportBot"},
    reportedUser:{username:"Alex",averageRating:0},
    work:{owner:null,canEscalate:true},
  }])));
  await render(React.createElement(ReportQueue,{reportId:"safety"}));
  expect(container.textContent).toContain("Urgent child-safety review");
  expect(button("Request second review")).toBeDefined();
  expect(button("Suspend 7 days")).toBeUndefined();
  expect(container.textContent).not.toContain("Suggested if confirmed");
});

it("opens accountability only on the super admin tab and compares decisions in the same group",async()=>{
  const endpoint="/api/admin/moderation/accountability?days=";
  const empty={closed:0,dismissed:0,decided:0,lifted:0,evidenceCases:0,opened:0,guided:0,overrides:0,explained:0};
  const totals={...empty,closed:5,dismissed:1,decided:4,lifted:1,evidenceCases:3,opened:2,guided:4,overrides:1,explained:1};
  const data={
    days:"30",asOf:new Date().toISOString(),totals,
    moderators:[{...totals,moderator:"Alex",guided:3,closed:4},{...empty,moderator:"Robin",guided:1,closed:1}],
    decisions:[
      {moderator:"Alex",category:"Spam",recommended:"warn_user",applied:"restrict_user",count:1},
      {moderator:"Robin",category:"Spam",recommended:"warn_user",applied:"warn_user",count:1},
      {moderator:"Alex",category:"Harassment",recommended:"suspend_user",applied:"suspend_user",count:2},
    ],
  };
  vi.stubGlobal("fetch",vi.fn(async (url:string)=>Response.json(url==="/api/admin/check-auth"
    ? {isAdmin:true,admin:{role:"super_admin"}} : {token:"stub"})));
  api.mockImplementation(async (_method:string,url:string)=>{
    if (url===endpoint+"30") return Response.json(data);
    if (url===endpoint+"7") return Response.json({days:"7",asOf:data.asOf,totals:empty,moderators:[],decisions:[]});
    if(url==="/api/admin/moderation/deadlines") return Response.json({overdue:0,soon:0});
    if(url.startsWith("/api/admin/moderation?")) return Response.json({counts:{pending:0},items:[],pauses:[],mailEnabled:false});
    return Response.json({mode:"off"});
  });
  await render(React.createElement(AdminPanel));
  expect(api).not.toHaveBeenCalledWith("GET",endpoint+"30");
  await act(async()=>button("Moderator accountability")!.dispatchEvent(new MouseEvent("mousedown",{button:0,bubbles:true})));
  const settle=()=>act(async()=>{await new Promise(resolve=>setTimeout(resolve,25));});
  await settle();
  expect(api).toHaveBeenCalledWith("GET",endpoint+"30");
  expect(container.textContent).toContain("1 of 4 decided appeals");
  expect(container.textContent).toContain("66.7%");
  expect(container.textContent).toContain("1 of 2 groups had different outcomes");
  const chart=()=>container.querySelector('[aria-label="Actions taken by moderator"]')!;
  expect(chart().textContent).toContain("Robin");
  expect(chart().textContent).toContain("Restriction 1");
  const choose=async(selector:string,value:string)=>{
    await act(async()=>{
      const menu=container.querySelector<HTMLSelectElement>(selector)!;
      menu.value=value;
      menu.dispatchEvent(new Event("change",{bubbles:true}));
    });
    await settle();
  };
  await choose('select:not([aria-label])',"Harassment · 7-day suspension");
  expect(chart().textContent).not.toContain("Robin");
  expect(chart().textContent).toContain("Suspension 2");
  await choose('select[aria-label="Reporting period"]',"7");
  expect(api).toHaveBeenCalledWith("GET",endpoint+"7");
  expect(container.textContent).toContain("No closed reports or decided appeals");
  expect(container.textContent).not.toMatch(/Robin|NaN|Infinity|0\.0%/);
});

it("hides old staff data if dashboard refresh fails",async()=>{
  const m={closed:1,dismissed:0,decided:0,lifted:0,evidenceCases:0,opened:0,guided:0,overrides:0,explained:0};
  api.mockResolvedValueOnce(Response.json({days:"30",asOf:new Date().toISOString(),totals:m,moderators:[{...m,moderator:"Alex"}],decisions:[]}))
    .mockRejectedValueOnce(Error("forbidden"));
  await render(React.createElement(ModeratorAccountability));
  expect(container.textContent).toContain("Alex");
  await act(async()=>button("Refresh")!.click());
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,20));});
  expect(container.textContent).toContain("Could not load accountability data");
  expect(container.textContent).not.toContain("Alex");
});
