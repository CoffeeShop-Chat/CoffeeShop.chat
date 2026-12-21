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
import {AdminIdle} from "@/components/admin/AdminIdle";
import SignInAlerts from "@/components/admin/SignInAlerts";
import AdminPanel from "@/pages/admin";
import SecurityAudit from "@/components/admin/SecurityAudit";
import { DeadlineAlerts } from "@/components/admin/ReviewDeadlines";
import ModerationPanel from "@/components/admin/ModerationPanel";
import ModeratorSessions from "@/components/admin/ModeratorSessions";
import AccessAlertNotice from "@/components/admin/AccessAlerts";
import AdminLockdown from "@/components/admin/AdminLockdown";
import ModeratorAccess from "@/components/admin/ModeratorAccess";
import { AdminPermissions } from "@/components/admin/AdminPermissions";
import Approvals from "@/components/admin/Approvals";
import {evidenceRequired} from "@shared/moderationSafeguards";
import StaffAlerts from "@/components/admin/StaffAlerts";
import {defaultThresholds} from "@shared/staffAlerts";
import QualityReviews from "@/components/admin/QualityReviews";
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
vi.mock("@/lib/analytics", () => ({trackChatSessionStart:vi.fn(),trackChatMessage:vi.fn()}));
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
  expect(button("Security audit")).toBeUndefined();
  expect(button("Emergency lockdown")).toBeUndefined();
  expect(api.mock.calls.some(([, url]) => url === "/api/admin/lockdown")).toBe(false);
  expect(button("Staff alerts")).toBeUndefined();
  expect(api).not.toHaveBeenCalledWith("GET","/api/admin/staff-alerts/count");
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

const qualityPath="/api/admin/quality-reviews";
const qualityWait=()=>act(async()=>{await new Promise(resolve=>setTimeout(resolve,25));});
const selectQualityDecision=async(value:string)=>{
  await act(async()=>{
    const menu=container.querySelector("select")!;
    menu.value=value;
    menu.dispatchEvent(new Event("change",{bubbles:true}));
  });
};
it("reveals the original action only after the independent reviewer submits a confirmed assessment",async()=>{
  const item={id:"blind-id",stage:"pending",kind:"user"};
  let submitted=false;
  api.mockImplementation(async(method:string,url:string)=>{
    if(method==="POST"){
      submitted=true;
      return Response.json({stage:"escalated",original:"ban_user",selection:"override"});
    }
    if(url===qualityPath+"/blind-id") return Response.json({...item,viewId:"view-id",reasons:["Spam"],evidence:[{subject:true,type:"text",content:"Sample evidence"}]});
    return Response.json({items:submitted?[]:[item],counts:{pending:submitted?0:1},more:false});
  });
  await render(React.createElement(QualityReviews,{superAdmin:false}));
  expect(button("Super admin review")).toBeUndefined();
  await act(async()=>button("Account review #blind-id")!.click());
  await qualityWait();
  expect(container.textContent).toContain("Sample evidence");
  expect(container.textContent).not.toContain("Permanent ban outside guidance");
  await selectQualityDecision("dismiss");
  await act(async()=>{
    const notes=container.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(notes,"No violation");
    notes.dispatchEvent(new Event("input",{bubbles:true}));
  });
  expect(button("Submit assessment")!.disabled).toBe(true);
  await act(async()=>container.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
  await act(async()=>button("Submit assessment")!.click());
  await qualityWait();
  expect(api).toHaveBeenCalledWith("POST",qualityPath+"/blind-id/assessment",{
    viewId:"view-id",assessment:"dismiss",note:"No violation",confirmed:true,
  });
  expect(container.textContent).toContain("Permanent ban outside guidance");
  expect(container.textContent).toContain("Sent to a super admin");
  expect(container.textContent).not.toContain("Sample evidence");
  expect(button("Account review #blind-id")).toBeUndefined();
});
it("opens a disagreement from the moderation alert and requests explicit correction instructions",async()=>{
  const item={id:"test-id",stage:"escalated",kind:"user"};
  vi.stubGlobal("fetch",vi.fn(async(url:string)=>Response.json(url==="/api/admin/check-auth"
    ? {isAdmin:true,admin:{role:"super_admin"}} : {token:"stub"})));
  api.mockImplementation(async(_method:string,url:string)=>{
    if(url===qualityPath+"/alerts") return Response.json({escalated:1,approved:1,blocked:2,overdue:1,unassigned:1});
    if(url.endsWith("/resolution"))return Response.json({stage:"approved",resolution:"approve"});
    if(url===qualityPath+"/test-id") return Response.json({...item,reasons:["Spam"],evidence:[],viewId:"view",
      owners:[{id:"robin",username:"Robin"}],options:["lift","addendum"],result:{original:"ban_user",assessment:"dismiss",selection:"override",rationale:"No violation"}});
    if(url===qualityPath+"?stage=escalated&offset=0") return Response.json({items:[item],counts:{pending:0,escalated:1,approved:0,closed:0}});
    if(url==="/api/admin/moderation/deadlines") return Response.json({overdue:0,soon:0});
    if(url.startsWith("/api/admin/moderation?")) return Response.json({counts:{pending:0},items:[],pauses:[],mailEnabled:false});
    return Response.json({mode:"off"});
  });
  await render(React.createElement(AdminPanel));
  await qualityWait();
  expect(container.textContent).toContain("No eligible independent reviewer for 2 cases");
  expect(button("Overdue corrections · 1")).toBeDefined();
  await act(async()=>button("Super admin review · 1")!.click());
  await qualityWait();
  await act(async()=>button("Account review #test-id")!.click());
  await qualityWait();
  expect(container.textContent).toContain("No violation");
  await selectQualityDecision("approve");
  expect(container.textContent).toContain("What correction do you authorize and why?");
  expect(button("Approve correction")!.disabled).toBe(true);
  expect(container.textContent).toContain("Verification is due 24 hours after approval");
  const select=async(index:number,value:string)=>act(async()=>{
    const menu=container.querySelectorAll("select")[index];
    menu.value=value;
    menu.dispatchEvent(new Event("change",{bubbles:true}));
  });
  await select(1,"lift");
  await select(2,"robin");
  await act(async()=>{
    const notes=container.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(notes,"Reverse this ban");
    notes.dispatchEvent(new Event("input",{bubbles:true}));
  });
  await act(async()=>container.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
  await act(async()=>button("Approve correction")!.click());
  await qualityWait();
  expect(api).toHaveBeenCalledWith("POST",qualityPath+"/test-id/resolution",{
    viewId:"view",resolution:"approve",kind:"lift",ownerId:"robin",note:"Reverse this ban",confirmed:true,
  });
});

it.each([true,false])("only offers verification when execution matches the approved correction (%s)",async(matches)=>{
  const now=new Date().toISOString();
  const followUp={owner:"Robin",mine:false,dueAt:now,overdue:true};
  const item={id:"task-id",stage:"approved",kind:"user",followUp};
  api.mockImplementation(async(_method:string,url:string)=>Response.json(url.includes("?stage=")
    ?{items:[item],counts:{pending:0,approved:1,escalated:0,closed:0}}
    :{...item,viewId:"task-view",reasons:[],evidence:[],result:{original:"ban_user",assessment:"dismiss",selection:"override",resolution:"approve",instruction:"Lift the ban"},
       correction:{...followUp,kind:"lift",approvedBy:"Supervisor",approvedAt:now,executedBy:"Robin",executedAt:now,matches}}));
  await render(React.createElement(QualityReviews,{superAdmin:true,initialStage:"approved"}));
  expect(container.textContent).toContain("Overdue");
  await act(async()=>button("Account review #task-id")!.click());
  await qualityWait();
  expect(container.textContent).toContain("Lift this ban or suspension");
  expect(container.textContent).toContain("Performed by");
  expect(!!container.querySelector('option[value="complete"]')).toBe(matches);
  if(!matches)expect(container.textContent).toContain("current state no longer matches");
});

it("keeps supervisor actions and evidence out of the moderator's assigned follow-up",async()=>{
 const item={id:"own-task",stage:"approved",kind:"user"};
 const now=new Date().toISOString();
 api.mockImplementation(async(_method:string,url:string)=>Response.json(url.includes("?stage=")
   ?{items:[item],counts:{pending:0,approved:1}}
   :{...item,task:{instruction:"Lift the ban",username:"Pat"},correction:{kind:"lift",mine:true,approvedAt:now,dueAt:now}}));
 await render(React.createElement(QualityReviews,{superAdmin:false,initialStage:"approved"}));
 await act(async()=>button("Account review #own-task")!.click());
 await qualityWait();
 expect(container.textContent).toContain("Assigned to you");
 expect(container.textContent).toContain("Pat");
 expect(container.textContent).not.toMatch(/Withdraw approval|Retained evidence|Verify and close/);
 expect(container.querySelector("form")).toBeNull();
});

it("pauses an obsolete assignment without prompting the owner to act",async()=>{
  const item={id:"expired",stage:"approved",kind:"user"};
  const now=new Date().toISOString();
  api.mockImplementation(async(_method:string,url:string)=>Response.json(url.includes("?stage=")
    ?{items:[item],counts:{pending:0,approved:1}}
    :{...item,task:{instruction:"",username:"Pat"},correction:{kind:"lift",mine:true,approvedAt:now,dueAt:now,outdated:true}}));
  await render(React.createElement(QualityReviews,{superAdmin:false,initialStage:"approved"}));
  await act(async()=>button("Account review #expired")!.click());
  await qualityWait();
  expect(container.textContent).toContain("Pause this correction");
  expect(container.textContent).not.toContain("Lift this ban or suspension");
});

const staffPath="/api/admin/staff-alerts";
const staffItem={id:"staff-test",moderator:"Alex",rule:"evidence",count:5,total:null,threshold:"5 or more",
  openedAt:"2026-12-15T11:00:00Z",lastAt:"2026-12-15T10:59:00Z",closedAt:null};
const alertList={items:[staffItem],more:false,open:1,thresholds:defaultThresholds};
it("opens the staff alert from the dashboard, requires context and refuses to announce a stale closure",async()=>{
  vi.stubGlobal("fetch",vi.fn(async(url:string)=>Response.json(url==="/api/admin/check-auth"
    ? {isAdmin:true,admin:{role:"super_admin"}} : {token:"stub"})));
  api.mockImplementation(async(method:string,url:string)=>{
    if(method==="POST") throw new Error("outdated");
    if(url===staffPath+"/count")return Response.json({open:1});
    if(url===staffPath+"?stage=open&offset=0")return Response.json(alertList);
    if(url===staffPath+"/staff-test")return Response.json({...staffItem,viewId:"logged-view",
      events:[{source:"8b52bf03-1234",at:staffItem.lastAt,label:"Opened evidence claimed by another moderator",account:"Case member",accountId:"case-member"}]});
    if(url==="/api/admin/moderation/deadlines") return Response.json({overdue:0,soon:0});
    if(url.startsWith("/api/admin/moderation?"))return Response.json({counts:{pending:0},items:[],pauses:[],mailEnabled:false});
    return Response.json({mode:"off"});
  });
  await render(React.createElement(AdminPanel));
  await qualityWait();
  expect(container.textContent).not.toContain("Alex");
  await act(async()=>button("Staff alerts · 1")!.click());
  await qualityWait();
  await act(async()=>button("Alex")!.click());
  await qualityWait();
  expect(container.textContent).toContain("Activity timeline");
  expect(container.textContent).toContain("#8b52bf03");
  expect(button("Risk timeline")).toBeDefined();
  expect(button("Record review and close")!.disabled).toBe(true);
  await selectQualityDecision("expected");
  await act(async()=>{
    const notes=container.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(notes,"Authorized handoff");
    notes.dispatchEvent(new Event("input",{bubbles:true}));
  });
  expect(button("Record review and close")!.disabled).toBe(true);
  await act(async()=>container.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
  await act(async()=>button("Record review and close")!.click());
  await qualityWait();
  expect(api).toHaveBeenCalledWith("POST",staffPath+"/staff-test/resolve",{note:"Authorized handoff",confirmed:true,outcome:"expected",viewId:"logged-view"});
  expect(container.textContent).toContain("Reopen the alert");
  expect(container.textContent).not.toContain("Review recorded");
});
it("validates staff alert thresholds, sends the original settings and hides stale data if refresh fails",async()=>{
  let changed=false;
  api.mockImplementation(async(method:string)=>{
    if(method==="POST"){changed=true;return Response.json({saved:true});}
    if(changed)throw new Error("offline");
    return Response.json(alertList);
  });
  await render(React.createElement(StaffAlerts));
  await act(async()=>button("Thresholds")!.click());
  for (const label of ["Security audit exports in 1 hour","Moderators with permission changes in 30 minutes","Sensitive access requests in 24 hours"]) {
    expect(container.textContent).toContain(label);
  }
  const setValue=async(value:string)=>act(async()=>{
    const field=container.querySelector<HTMLInputElement>('input[type=number]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(field,value);
    field.dispatchEvent(new Event("input",{bubbles:true}));
  });
  const confirm=()=>act(async()=>container.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
  await setValue("1");await confirm();
  expect(button("Save thresholds")!.disabled).toBe(true);
  await setValue("7");
  expect(button("Save thresholds")!.disabled).toBe(true);
  await confirm();
  await act(async()=>button("Save thresholds")!.click());
  await qualityWait();
  expect(api).toHaveBeenCalledWith("POST",staffPath+"/thresholds",{previous:defaultThresholds,thresholds:{...defaultThresholds,evidence:7},confirmed:true});
  expect(container.textContent).toContain("Unable to load staff alerts");
  expect(container.textContent).not.toContain("Alex");
});


it("records an outside evidence purpose before rendering a private exchange",async()=>{
  const report={id:"outside",reportedUserId:"abc",contextType:"conversation",reasons:["Spam"],
    reportTimestamp:new Date().toISOString(),status:"pending",reporter:{username:"Sam"},reportedUser:{username:"Alex",averageRating:0}};
  vi.stubGlobal("fetch",vi.fn(async(url:string)=>url.endsWith("/evidence")
    ?Response.json({message:evidenceRequired},{status:403}):Response.json([report])));
  api.mockImplementation(async()=>Response.json({evidence:[{id:"m",content:"private exchange",senderId:"abc",messageCreatedAt:new Date().toISOString()}]}));
  await render(React.createElement(ReportQueue,{reportId:"outside"}));
  await act(async()=>button("View conversation")!.click());
  expect(container.textContent).not.toContain("private exchange");
  expect(button("Record and open")!.disabled).toBe(true);
  await act(async()=>{
    const select=container.querySelector<HTMLOptionElement>('option[value="audit"]')!.closest("select")!;
    select.value="audit";
    select.dispatchEvent(new Event("change",{bubbles:true}));
  });
  await act(async()=>button("Record and open")!.click());
  expect(api).toHaveBeenCalledWith("POST","/api/admin/reports/outside/evidence",{purpose:"audit"});
  expect(container.textContent).toContain("private exchange");
});

it("requires a reviewed request, note and confirmation before a decision and hides super admin history",async()=>{
 const path="/api/admin/approvals";
 const row={id:"batch",kind:"bulk",requester:"Alex",createdAt:new Date().toISOString(),expiresAt:new Date().toISOString(),count:1};
 let done=false;
 api.mockImplementation(async(method:string,url:string)=>{
  if(method==="POST"){done=true;return Response.json({status:"declined"});}
  if(url.includes("?"))return Response.json({items:done?[]:[row],more:false});
  return Response.json({...row,reason:"Spam wave",active:true,targets:[{id:"target",username:"subject"}],viewId:"verified"});
 });
 await render(React.createElement(Approvals,{superAdmin:false}));
 expect(button("Emergency hold log")).toBeUndefined();
 await act(async()=>button("Review request")!.click());
 await qualityWait();
 expect(container.textContent).toContain("Spam wave");
 expect(button("Record decision")!.disabled).toBe(true);
 await act(async()=>container.querySelectorAll<HTMLInputElement>('input[type=radio]')[1].click());
 await act(async()=>{
  const notes=container.querySelector("textarea")!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(notes,"Insufficient evidence");
  notes.dispatchEvent(new Event("input",{bubbles:true}));
 });
 expect(button("Record decision")!.disabled).toBe(true);
 await act(async()=>container.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
 await act(async()=>button("Record decision")!.click());
 await qualityWait();
 expect(api).toHaveBeenCalledWith("POST",path+"/batch/decision",{viewId:"verified",note:"Insufficient evidence",confirmed:true,approve:false});
 expect(container.textContent).toContain("Decision recorded");
 expect(container.textContent).not.toContain("Spam wave");
});

it("starts support-only staff on support without fetching moderation records",async()=>{
 const fetcher=vi.fn(async(url:string)=>Response.json(url.endsWith("check-auth")
   ?{isAdmin:true,admin:{role:"moderator",permissions:["support"]}}:url.endsWith("csrf-token")?{token:"stub"}:[]));
 vi.stubGlobal("fetch",fetcher);
 api.mockImplementation(async()=>Response.json([]));
 await render(React.createElement(AdminPanel));
 expect(button("Bug Reports")?.getAttribute("aria-selected")).toBe("true");
 for(const name of ["Moderator access","Moderator sessions","Users","Ban appeals","User Reports","Approvals","Joining","Quality reviews"])expect(button(name)).toBeUndefined();
 expect(api.mock.calls.some(([,url])=>url.includes("/moderation")||url.includes("/approvals"))).toBe(false);
});

it("keeps investigation, private evidence and ban actions off a case-only report",async()=>{
 vi.stubGlobal("fetch",vi.fn(async()=>Response.json([{id:"case",reportedUserId:"abc",contextType:"conversation",reasons:["Spam"],
   reportTimestamp:new Date().toISOString(),status:"pending",reporter:{username:"Sam"},reportedUser:{username:"Alex",averageRating:0}}])));
 await render(React.createElement(AdminPermissions.Provider,{value:["cases"]},React.createElement(ReportQueue,{reportId:"case"})));
 expect(button("Dismiss")).toBeDefined();
 for(const name of ["View conversation","Same network","Risk timeline","Ban User"])expect(button(name)).toBeUndefined();
});

it("explains permission dependencies and sends the current revision and fresh code only after confirmation",async()=>{
 const path="/api/admin/moderator-access";
 const row={id:"id",username:"Alex",permissions:["support"],enrolled:true,revision:"version"};
 api.mockImplementation(async(method:string)=>Response.json(method==="GET"?{items:[row]}:{}));
 await render(React.createElement(ModeratorAccess));
 await act(async()=>button("Edit access")!.click());
 const option=(name:string)=>Array.from(container.querySelectorAll("label")).find(l=>l.textContent?.includes(name))!.querySelector("input")!;
 await act(async()=>option("Bans and appeals").click());
 expect(option("Account investigations").checked).toBe(true);
 await act(async()=>option("Account investigations").click());
 expect(option("Bans and appeals").checked).toBe(false);
 await act(async()=>option("Private evidence").click());
 expect(option("Case review").checked).toBe(true);
 expect(button("Save permissions")!.disabled).toBe(true);
 await act(async()=>{
   for(const [field,value] of [[container.querySelector("textarea")!,"Assigned to reviews"],[option("Fresh authenticator"),"654321"]] as const){
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),"value")!.set!.call(field,value);
    field.dispatchEvent(new Event("input",{bubbles:true}));
   }
 });
 expect(button("Save permissions")!.disabled).toBe(true);
 await act(async()=>option("I reviewed").click());
 await act(async()=>button("Save permissions")!.click());
 expect(api).toHaveBeenCalledWith("PUT",path+"/id",{revision:"version",reason:"Assigned to reviews",confirmed:true,code:"654321",permissions:["cases","evidence","support"]});
 expect(container.textContent).toContain("Access updated for Alex");
});

it("shows active and pending sessions and confirms the exact session selected",async()=>{
 const now=new Date().toISOString();
 const active={id:"active-id",device:"Chrome on macOS",createdAt:now,verifiedAt:now,expiresAt:now,lastSeenAt:now};
 const waiting={...active,id:"pending-id",device:"Safari on iOS",verifiedAt:null};
 const row={id:"moderator",username:"Alex",revision:"first",suspendedAt:null,sessions:[active,waiting]};
 let ended=false;
 api.mockImplementation(async(method:string)=>{
   if(method==="POST"){ended=true;return Response.json({action:"revoke",count:1});}
   return Response.json({items:[ended?{...row,sessions:[waiting]}:row],events:[]});
 });
 await render(React.createElement(ModeratorSessions));
 expect(container.textContent).toContain("Awaiting two-step sign-in");
 await act(async()=>button("End session")!.click());
 const dialog=document.querySelector('[role="dialog"]')!;
 expect(dialog.textContent).toContain("Chrome on macOS");
 expect(dialog.textContent).not.toContain("Safari on iOS");
 const save=[...dialog.querySelectorAll("button")].find(b=>b.textContent==="End session")!;
 expect(save.disabled).toBe(true);
 await act(async()=>{
   for(const [field,value] of [[dialog.querySelector("textarea")!,"Reported lost device"],[dialog.querySelector('input[inputmode="numeric"]')!,"654321"]] as const){
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),"value")!.set!.call(field,value);
    field.dispatchEvent(new Event("input",{bubbles:true}));
   }
 });
 expect(save.disabled).toBe(true);
 await act(async()=>dialog.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
 await act(async()=>save.click());
 await qualityWait();
 expect(api).toHaveBeenCalledWith("POST","/api/admin/moderator-sessions/moderator",{action:"revoke",revision:"first",reason:"Reported lost device",code:"654321",confirmed:true,sessionId:"active-id"});
 expect(container.textContent).toContain("Session ended");
 expect(container.textContent).not.toContain("Chrome on macOS");
 expect(container.textContent).toContain("Safari on iOS");
});
it("closes a revoked dashboard on focus without signing out the regular account",async()=>{
 let active=true;
 const check=vi.fn(async(url:string)=>Response.json(url.endsWith("check-auth")?
   {isAdmin:active,admin:{id:"current",role:"moderator",permissions:[]}}:{token:"stub"}));
 vi.stubGlobal("fetch",check);
 await render(React.createElement(AdminPanel));
 expect(button("Security")).toBeDefined();
 active=false;
 await act(async()=>{window.dispatchEvent(new Event("focus"));});
 await qualityWait();
 expect(button("Security")).toBeUndefined();
 expect(check.mock.calls.every(([url])=>url.startsWith("/api/admin/"))).toBe(true);
});

it("warns before idle expiry, ignores synthetic activity and waits for the server to extend", async () => {
  const timing={id:"active",started:Date.now(),remainingMs:115000,absolute:false};
  api.mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce(Response.json({clock:{id:"active",remainingMs:1800000,absolute:false}}));
  await render(React.createElement(AdminIdle,{timing,logout:vi.fn()}));
  const stay=()=>Array.from(document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')).find(b=>b.textContent==="Stay signed in");
  expect(stay()).toBeDefined();
  window.dispatchEvent(new KeyboardEvent("keydown",{key:"b"}));
  window.dispatchEvent(new Event("focus"));
  expect(api).not.toHaveBeenCalled();
  await act(async()=>stay()!.click());
  expect(document.body.textContent).toContain("Couldn’t extend");
  await act(async()=>stay()!.click());
  expect(api).toHaveBeenCalledWith("POST","/api/admin/session/activity",{id:"active"});
  expect(stay()).toBeUndefined();
});
it("respects the absolute limit even on waking a sleeping tab",async()=>{
  const expired=vi.fn();
  window.addEventListener("admin-session-expired",expired);
  const timing={id:"old",started:Date.now(),remainingMs:60000,absolute:true};
  try {
    await render(React.createElement(AdminIdle,{timing,logout:vi.fn()}));
    expect(document.body.textContent).toContain("24-hour session limit");
    expect(document.body.textContent).not.toContain("Stay signed in");
    const dismiss=Array.from(document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')).find(b=>b.textContent==="Return to work");
    await act(async()=>dismiss!.click());
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    const now=vi.spyOn(Date,"now").mockReturnValue(timing.started+61000);
    try {await act(async()=>{document.dispatchEvent(new Event("visibilitychange"))})}
    finally {now.mockRestore()}
    expect(expired).toHaveBeenCalledOnce();
    expect(api).not.toHaveBeenCalled();
  } finally {window.removeEventListener("admin-session-expired",expired)}
});
it("confirms an unfamiliar sign-in review and offers a separate session action",async()=>{
  const item={id:"alert",sessionId:"8fffffff",username:"Morgan",role:"moderator",canReview:true,device:"Safari on iOS",active:true,backup:true,signedInAt:new Date().toISOString()};
  let saved=false;
  const sessions=vi.fn();
  api.mockImplementation(async(method:string)=>{
    if(method==="POST"){saved=true;return Response.json({outcome:"concern"})}
    return Response.json({items:saved?[]:[item],more:false});
  });
  await render(React.createElement(SignInAlerts,{sessions}));
  await qualityWait();
  expect(container.textContent).toContain("Backup code");
  await act(async()=>button("Review sign-in")!.click());
  expect(button("Record review")!.disabled).toBe(true);
  await act(async()=>container.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1].click());
  await act(async()=>container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  await act(async()=>{
    const input=container.querySelector<HTMLInputElement>('input[inputmode="numeric"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input,"123456");
    input.dispatchEvent(new Event("input",{bubbles:true}));
  });
  await act(async()=>button("Record review")!.click());
  await qualityWait();
  expect(api).toHaveBeenCalledWith("POST","/api/admin/sign-in-alerts/alert/review",{outcome:"concern",confirmed:true,code:"123456"});
  expect(container.textContent).toContain("Browser forgotten");
  expect(sessions).not.toHaveBeenCalled();
  await act(async()=>button("Open moderator sessions")!.click());
  expect(sessions).toHaveBeenCalledOnce();
});

it("prioritizes inactivity warnings and distinguishes automatic suspension from manual action",async()=>{
  const now=new Date().toISOString();
  const row={id:"dormant",username:"Morgan",revision:"old",suspendedAt:null,sessions:[],lastActivity:now,inactivityDeadline:now,warning:true,warningSent:false};
  api.mockResolvedValue({json:async()=>({items:[
    {...row,id:"paused",username:"Taylor",warning:false,suspendedAt:now,suspendedForInactivity:true},
    row,
  ],events:[],warningMailEnabled:false})});
  await render(React.createElement(ModeratorSessions));
  await qualityWait();
  expect(container.textContent).toContain("1 due for suspension");
  expect(container.textContent).toContain("Email reminders are off");
  expect(container.textContent).toContain("Suspended for inactivity");
  await act(async()=>button("Show due accounts")!.click());
  expect(container.textContent).toContain("Morgan");
  expect(container.textContent).not.toContain("Taylor");
  expect(button("Restore access")).toBeUndefined();
  await act(async()=>button("Show all moderators")!.click());
  await act(async()=>button("Restore access")!.click());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("fresh 60-day period");
});

it("filters access reviews and confirms existing permissions without granting new tools",async()=>{
  const now=new Date().toISOString();
  const row={id:"review-id",username:"Alex",permissions:["cases","evidence","support"],revision:"current",enrolled:true,
    reviewState:"overdue",dueAt:now,recentActivity:{support:now}};
  const other={...row,id:"other",username:"Morgan",reviewState:"due"};
  api.mockImplementation(async(method:string)=>Response.json(method==="GET"?{items:[row,other]}:{}));
  await render(React.createElement(ModeratorAccess));
  await qualityWait();
  await act(async()=>button("Overdue · 1")!.click());
  expect(container.textContent).toContain("Review overdue");
  expect(container.textContent).not.toContain("Morgan");
  await act(async()=>button("Review access")!.click());
  expect(container.textContent).toContain("Last audited activity");
  expect(container.textContent).toContain("No matching activity recorded");
  expect(container.textContent).not.toContain("Bans and appeals");
  const input=(name:string)=>Array.from(container.querySelectorAll("label")).find(l=>l.textContent?.includes(name))!.querySelector("input")!;
  expect(button("Record quarterly review")!.disabled).toBe(true);
  await act(async()=>input("Case review").click());
  expect(input("Private evidence").checked).toBe(false);
  await act(async()=>{
    for(const [field,value] of [[container.querySelector("textarea")!,"Duties confirmed with lead"],[input("Fresh authenticator"),"654321"]] as const){
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),"value")!.set!.call(field,value);
      field.dispatchEvent(new Event("input",{bubbles:true}));
    }
  });
  expect(button("Record quarterly review")!.disabled).toBe(true);
  await act(async()=>input("I confirmed").click());
  await act(async()=>button("Record quarterly review")!.click());
  expect(api).toHaveBeenCalledWith("POST","/api/admin/moderator-access/review-id/review",{revision:"current",reason:"Duties confirmed with lead",confirmed:true,code:"654321",permissions:["support"]});
  expect(container.textContent).toContain("Quarterly review recorded for Alex");
});

it("grants temporary tools with prerequisites, a bounded duration and fresh confirmation",async()=>{
  const expiresAt=new Date(Date.now()+7200000).toISOString();
  const row={id:"mod",username:"Alex",enrolled:true,permissions:["support"],revision:"rev",temporary:[],mayGrantTemporary:true,temporaryLimit:expiresAt};
  api.mockImplementation(async(method:string)=>Response.json(method==="GET"?{items:[row]}:{expiresAt}));
  await render(React.createElement(ModeratorAccess));
  await qualityWait();
  await act(async()=>button("Manage temporary access")!.click());
  const input=(name:string)=>Array.from(container.querySelectorAll("label")).find(l=>l.textContent?.includes(name))!.querySelector("input")!;
  await act(async()=>input("Bans and appeals").click());
  expect(input("Account investigations").checked).toBe(true);
  expect(container.textContent).toContain("Limited by the next review");
  expect(button("Grant temporary access")!.disabled).toBe(true);
  await act(async()=>{
    for (const [field,value] of [[input("Duration in hours"),"1"],[container.querySelector("textarea")!,"Review incident queue"],[input("Fresh authenticator"),"654321"]] as const) {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),"value")!.set!.call(field,value);
      field.dispatchEvent(new Event("input",{bubbles:true}));
    }
  });
  expect(container.textContent).toContain("Estimated end");
  await act(async()=>input("I checked").click());
  await act(async()=>button("Grant temporary access")!.click());
  expect(api).toHaveBeenCalledWith("POST","/api/admin/moderator-access/mod/temporary",{revision:"rev",action:"grant",permissions:["investigations","bans"],hours:1,confirmed:true,reason:"Review incident queue",code:"654321"});
  expect(container.textContent).toContain("Temporary access granted to Alex");
});

it("previews dependent revocations without mixing temporary tools into quarterly reviews",async()=>{
  const grantedAt=new Date().toISOString();
  const expiresAt=new Date(Date.now()+3600000).toISOString();
  const temporary=["cases","evidence"].map(permission=>({id:permission,permission,grantedAt,expiresAt,grantedBy:"Lead"}));
  const row={id:"mod",username:"Alex",enrolled:true,permissions:["support"],revision:"rev",temporary,mayGrantTemporary:true,temporaryLimit:expiresAt};
  api.mockImplementation(async()=>Response.json({items:[row,{...row,id:"other",username:"Morgan",temporary:[]}]}));
  await render(React.createElement(ModeratorAccess));
  await qualityWait();
  await act(async()=>button("Temporary access · 1")!.click());
  expect(container.textContent).not.toContain("Morgan");
  await act(async()=>button("Manage temporary access")!.click());
  await act(async()=>button("End early")!.click());
  expect(container.textContent).toContain("Also ends Private evidence");
  expect(button("End temporary access")!.disabled).toBe(true);
  await act(async()=>button("Moderators")!.click());
  await act(async()=>button("Review access")!.click());
  expect(container.querySelector("fieldset")!.textContent).not.toContain("Private evidence");
  expect(container.querySelector("fieldset")!.textContent).toContain("Support");
});
it("removes expired support tools from the open panel while preserving permanent trivia access",async()=>{
  const temporary=[{permission:"support",expiresAt:new Date(Date.now()+60000).toISOString(),remainingMs:60000}];
  vi.stubGlobal("fetch",vi.fn(async(url:string)=>Response.json(url.endsWith("check-auth")?
    {isAdmin:true,admin:{id:"current",role:"moderator",permissions:["support","trivia"],temporary}}:url.endsWith("csrf-token")?{token:"stub"}:[])));
  api.mockImplementation(async()=>Response.json([]));
  await render(React.createElement(AdminPanel));
  expect(container.textContent).toContain("Temporary access");
  expect(button("Bug Reports")).toBeDefined();
  const now=vi.spyOn(Date,"now").mockReturnValue(Date.now()+61000);
  try {
    Object.defineProperty(document,"hidden",{configurable:true,value:true});
    await act(async()=>{document.dispatchEvent(new Event("visibilitychange"))});
    expect(button("Bug Reports")).toBeUndefined();
    expect(container.textContent).toContain("trivia management API");
    expect(container.textContent).not.toContain("Temporary access");
  }finally{now.mockRestore();Reflect.deleteProperty(document,"hidden")}
});

const accessInput = (name: string) =>
  Array.from(container.querySelectorAll("label"))
    .find((l) => l.textContent?.includes(name))!
    .querySelector("input")!;
async function fillAccessConfirmation() {
  await act(async () => {
    for (const [field, value] of [
      [container.querySelector("textarea")!, "Checked shift coverage"],
      [accessInput("Fresh authenticator"), "654321"],
    ] as const) {
      Object.getOwnPropertyDescriptor(
        Object.getPrototypeOf(field),
        "value"
      )!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
}
const proposal = {
  id: "request",
  username: "Alex",
  requester: "Sam",
  previous: ["support"],
  permissions: ["settings"],
  reason: "Manage invitations this week",
  requestedAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 3600000).toISOString(),
  state: "pending",
};
it.each(["Edit access", "Manage temporary access"])(
  "shows the second approval requirement in %s and only lets the requester withdraw",
  async (action) => {
    const row = {
      id: "mod",
      username: "Alex",
      permissions: ["support"],
      enrolled: true,
      revision: null,
      temporary: [],
      mayGrantTemporary: true,
      temporaryLimit: proposal.expiresAt,
    };
    let pending = false;
    api.mockImplementation(async (method: string, url: string) => {
      if (method === "GET")
        return Response.json(
          url.includes("/requests")
            ? { requests: pending ? [{ ...proposal, own: true }] : [] }
            : { items: [row] }
        );
      pending = true;
      return Response.json({ pending: true }, { status: 202 });
    });
    await render(React.createElement(ModeratorAccess));
    await act(async () => button(action)!.click());
    await act(async () => accessInput("Server management").click());
    expect(container.textContent).toContain("Another super admin");
    await fillAccessConfirmation();
    await act(async () =>
      accessInput(action === "Edit access" ? "I reviewed" : "I checked").click()
    );
    await act(async () => button("Request approval")!.click());
    await qualityWait();
    expect(container.textContent).toContain(
      "Approval requested for Alex. Access is unchanged."
    );
    expect(button("Withdraw")).toBeDefined();
    expect(button("Approve")).toBeUndefined();
    expect(button("Reject")).toBeUndefined();
  }
);
it("previews removals and submits only the decision after independent confirmation", async () => {
  api.mockImplementation(async (method: string, url: string) =>
    Response.json(
      method === "GET" && url.includes("/requests")
        ? { requests: [proposal] }
        : { items: [] }
    )
  );
  await render(React.createElement(ModeratorAccess));
  expect(container.textContent).toContain("Grant Server management");
  expect(container.textContent).toContain("Remove Support");
  expect(container.textContent).toContain("Requested by Sam");
  await act(async () => button("Approve")!.click());
  await fillAccessConfirmation();
  expect(button("Confirm approval")!.disabled).toBe(true);
  await act(async () => accessInput("I reviewed").click());
  await act(async () => button("Confirm approval")!.click());
  expect(api).toHaveBeenCalledWith(
    "POST",
    "/api/admin/moderator-access/requests/request/decision",
    {
      decision: "approved",
      confirmed: true,
      reason: "Checked shift coverage",
      code: "654321",
    }
  );
  expect(container.textContent).toContain("Request for Alex approved.");
});

it("opens review and unread rejection queues from private access alerts", async () => {
  const onOpen = vi.fn();
  api.mockResolvedValue(
    Response.json({
      total: 4,
      reviewable: 3,
      soon: 2,
      unread: 1,
      mailEnabled: true,
    })
  );
  await render(React.createElement(AccessAlertNotice, { onOpen }));
  expect(container.textContent).toContain("3 awaiting your review");
  expect(container.textContent).toContain("2 expiring soon");
  expect(container.textContent).toContain("One of your requests was rejected.");
  await act(async () => button("Review requests")!.click());
  await act(async () => button("View rejections")!.click());
  expect(onOpen.mock.calls).toEqual([[false], [true]]);
});
it("keeps the review prompt off the dashboard for the requester", async () => {
  api.mockResolvedValue(
    Response.json({ total: 1, reviewable: 0, soon: 0, unread: 0 })
  );
  await render(React.createElement(AccessAlertNotice, { onOpen: vi.fn() }));
  expect(container.textContent).toBe("");
});
it("marks a rejection read without hiding the decision in history and flags deadlines even without email", async () => {
  const path = "/api/admin/moderator-access/requests";
  let unread = true;
  api.mockImplementation(async (method: string, url: string) => {
    if (method === "POST") {
      unread = false;
      return Response.json({ read: true });
    }
    if (url === path + "/alerts")
      return Response.json({
        total: 1,
        reviewable: 1,
        soon: 1,
        unread: Number(unread),
        mailEnabled: false,
      });
    if (!url.startsWith(path)) return Response.json({ items: [] });
    const rejected = {
      ...proposal,
      own: true,
      state: "rejected",
      decidedAt: new Date().toISOString(),
      decisionReason: "Coverage is already arranged",
      reviewer: "Taylor",
      unread,
    };
    return Response.json({
      requests: url.includes("unread=true")
        ? unread
          ? [rejected]
          : []
        : url.includes("history=true")
        ? [rejected]
        : [{ ...proposal, expiringSoon: true }],
    });
  });
  await render(React.createElement(ModeratorAccess, { initialUnread: true }));
  expect(container.textContent).toContain("Email alerts are off");
  expect(container.textContent).toContain("Coverage is already arranged");
  await act(async () => button("Mark as read")!.click());
  await qualityWait();
  expect(api).toHaveBeenCalledWith("POST", path + "/request/read", {});
  expect(container.textContent).toContain("No unread rejections.");
  await act(async () => button("Request history")!.click());
  await qualityWait();
  expect(container.textContent).toContain("Coverage is already arranged");
  expect(button("Mark as read")).toBeUndefined();
  await act(async () => button("Pending requests")!.click());
  await qualityWait();
  expect(container.textContent).toContain("Expiring soon");
});

const auditRoster = {
  administrators: [
    {
      userId: "first",
      username: "Alex",
      actions: 5,
      signIns: 2,
      suspensions: 0,
    },
    {
      userId: "second",
      username: "Morgan",
      actions: 7,
      signIns: 1,
      suspensions: 1,
    },
  ],
};
async function auditInput(
  field: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  value: string
) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(field),
      "value"
    )!.set!.call(field, value);
    field.dispatchEvent(
      new Event(field instanceof HTMLSelectElement ? "change" : "input", {
        bubbles: true,
      })
    );
  });
}
const confirmAudit = async () => {
  await auditInput(accessInput("Fresh authenticator"), "654321");
  await act(async () => accessInput("I’ll keep").click());
};
it("downloads a security audit CSV for the exact confirmation and clears the code on selection changes", async () => {
  const clicked = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(() => {});
  const create = vi.fn(() => "blob:test");
  class MockURL extends URL {
    static createObjectURL = create;
    static revokeObjectURL = vi.fn();
  }
  vi.stubGlobal("URL", MockURL);
  api.mockImplementation(async (method: string) =>
    method === "GET"
      ? Response.json(auditRoster)
      : new Response("event_id\r\nrecord\r\n", {
          headers: { "Content-Type": "text/csv", "X-Audit-Row-Count": "2" },
        })
  );
  try {
    await render(React.createElement(SecurityAudit));
    expect(container.textContent).toContain("16 events");
    expect(button("Download CSV")!.disabled).toBe(true);
    await confirmAudit();
    expect(button("Download CSV")!.disabled).toBe(false);
    await auditInput(container.querySelector("select")!, "first");
    expect(button("Download CSV")!.disabled).toBe(true);
    expect(accessInput("Fresh authenticator").value).toBe("");
    expect(container.textContent).toContain("7 events");
    await act(async () => button("Sign-in alerts")!.click());
    expect(container.textContent).toContain("2 events");
    const [from, to] = [
      ...container.querySelectorAll<HTMLInputElement>('input[type="date"]'),
    ].map((field) => field.value);
    await confirmAudit();
    await act(async () => button("Download CSV")!.click());
    expect(api).toHaveBeenCalledWith(
      "POST",
      "/api/admin/security-audit/export",
      {
        from,
        to,
        source: "signIns",
        administrator: "first",
        code: "654321",
        confirmed: true,
      },
      expect.anything()
    );
    expect(create).toHaveBeenCalledOnce();
    expect(clicked.mock.contexts[0]?.download).toBe(
      "security-audit-" + from + "-to-" + to + ".csv"
    );
    expect(container.textContent).toContain("Download started for 2 events.");
    expect(button("Download CSV")!.disabled).toBe(true);
    expect(container.querySelector("a")).toBeNull();
  } finally {
    clicked.mockRestore();
  }
});
it("blocks an oversized security audit, empty selection and reversed dates", async () => {
  api.mockImplementation(async () =>
    Response.json({
      administrators: [{ ...auditRoster.administrators[0], actions: 10001 }],
    })
  );
  await render(React.createElement(SecurityAudit));
  expect(container.textContent).toContain("file limit");
  expect(button("Download CSV")).toBeUndefined();
  await act(async () => button("Inactivity suspensions")!.click());
  expect(container.textContent).toContain("No matching events");
  await auditInput(accessInput("Through (UTC)"), "2020-01-01");
  expect(container.textContent).toContain("Choose a valid range");
  expect(button("Download CSV")).toBeUndefined();
  expect(api).toHaveBeenCalledOnce();
});
it("requires a new code and confirmation after a security audit export fails", async () => {
  api.mockImplementation(async (method: string) => {
    if (method === "GET") return Response.json(auditRoster);
    throw new Error("403: Use a fresh code from your authenticator app.");
  });
  await render(React.createElement(SecurityAudit));
  await confirmAudit();
  await act(async () => button("Download CSV")!.click());
  expect(container.textContent).toContain("Use a fresh code");
  expect(accessInput("Fresh authenticator").value).toBe("");
  expect(accessInput("I’ll keep").checked).toBe(false);
  expect(container.textContent).not.toContain("Download started");
});

it.each([
  [
    "exports",
    "Frequent security audit exports",
    "3 exports",
    "500 rows",
    "authorized audit",
  ],
  [
    "permissions",
    "Permission changes across moderators",
    "5 distinct moderators",
    "Moderator · Taylor",
    "planned rotations",
  ],
  [
    "requests",
    "Repeated sensitive access requests",
    "3 requests",
    "Moderator · Taylor",
    "Request history",
  ],
])(
  "shows the %s staff alert with review guidance and no member risk link",
  async (rule, title, summary, context, guide) => {
    const row = { ...staffItem, rule, count: rule === "permissions" ? 5 : 3 };
    api.mockImplementation(async (_method: string, url: string) => {
      if (url.endsWith("/count")) return Response.json({ open: 1 });
      if (url.endsWith("/staff-test"))
        return Response.json({
          ...row,
          viewId: "audit-view",
          events: [
            {
              at: staffItem.lastAt,
              source: "12345678-abcd",
              label: "Audited activity",
              staffTarget: rule === "exports" ? null : "Taylor",
              exportRows: rule === "exports" ? 500 : null,
            },
          ],
        });
      return Response.json({ ...alertList, items: [row] });
    });
    await render(React.createElement(StaffAlerts));
    expect(container.textContent).toContain(summary);
    await act(async () => button(title)!.click());
    await qualityWait();
    expect(container.textContent).toContain(guide);
    expect(container.textContent).toContain(context);
    expect(button("Risk timeline")).toBeUndefined();
    expect(container.textContent).toContain("#12345678");
  }
);

it("refreshes the staff alert queue only when the visible open count changes", async () => {
  let open = 0;
  api.mockImplementation(async (_method: string, url: string) =>
    Response.json(
      url.endsWith("/count")
        ? { open }
        : {
            ...alertList,
            open,
            items: open ? [{ ...staffItem, rule: "exports" }] : [],
          }
    )
  );
  await render(React.createElement(StaffAlerts));
  const lists = () =>
    api.mock.calls.filter(([, url]) => url.includes("?stage=")).length;
  const poll = async () => {
    await act(async () => {
      await client.refetchQueries({ queryKey: [staffPath, "count"] });
    });
    await qualityWait();
  };
  await poll();
  expect(lists()).toBe(1);
  open = 1;
  await poll();
  await qualityWait();
  expect(lists()).toBe(2);
  expect(button("Frequent security audit exports")).toBeDefined();
});

const lockdownPath = "/api/admin/lockdown";
const unlocked = { active: false, revision: null, sessions: 2, pending: 1 };
const locked = {
  active: true,
  revision: "current",
  sessionsEnded: 3,
  changedBy: "Morgan",
  until: new Date(Date.now() + 3600000).toISOString(),
};
it("confirms lockdown duration and uses the current revision for early release", async () => {
  api.mockImplementation(async (method: string, _url: string, body?: any) =>
    Response.json(method === "GET" || body.action === "end" ? unlocked : locked)
  );
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  await act(async () => button("Emergency lockdown")!.click());
  expect(button("1 hour")!.getAttribute("aria-pressed")).toBe("true");
  await fillAccessConfirmation();
  expect(button("Start lockdown")!.disabled).toBe(true);
  await act(async () => accessInput("I confirm").click());
  await act(async () => button("15 minutes")!.click());
  expect(button("Start lockdown")!.disabled).toBe(true);
  await act(async () => accessInput("I confirm").click());
  await act(async () => button("Start lockdown")!.click());
  await qualityWait();
  expect(api).toHaveBeenCalledWith("POST", lockdownPath, {
    action: "start",
    minutes: 15,
    revision: null,
    code: "654321",
    reason: "Checked shift coverage",
    confirmed: true,
  });
  expect(container.textContent).toContain("3 sessions ended");
  await act(async () => button("End lockdown")!.click());
  expect(accessInput("Fresh authenticator").value).toBe("");
  await fillAccessConfirmation();
  await act(async () => accessInput("I confirm").click());
  await act(async () => button("End lockdown")!.click());
  await qualityWait();
  expect(api).toHaveBeenCalledWith("POST", lockdownPath, {
    action: "end",
    revision: "current",
    code: "654321",
    reason: "Checked shift coverage",
    confirmed: true,
  });
  expect(container.textContent).toContain("must sign in again");
});
it("clears rejected lockdown confirmations and prevents stale extensions", async () => {
  api.mockImplementation(async (method: string) => {
    if (method === "POST") throw new Error("403: Use a fresh code.");
    return Response.json(locked);
  });
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  await act(async () => button("Extend lockdown")!.click());
  await fillAccessConfirmation();
  await act(async () => accessInput("I confirm").click());
  await act(async () => button("Extend lockdown")!.click());
  await qualityWait();
  expect(container.textContent).toContain("Use a fresh code.");
  expect(accessInput("Fresh authenticator").value).toBe("");
  expect(accessInput("I confirm").checked).toBe(false);
  await act(async () => {
    client.setQueryData([lockdownPath], { ...locked, revision: "new" });
  });
  await qualityWait();
  expect(container.textContent).toContain("Lockdown status changed");
  expect(button("Extend lockdown")).toBeUndefined();
});

it("shows the last known lockdown deadline without offering changes when a refresh fails", async () => {
  api.mockResolvedValueOnce(Response.json(locked)).mockRejectedValueOnce(new Error("Offline"));
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  await act(async () => {
    await client.invalidateQueries({ queryKey: [lockdownPath] });
  });
  await qualityWait();
  expect(container.textContent).toContain("Lockdown status unavailable");
  expect(container.textContent).toContain(new Date(locked.until).toLocaleString());
  expect(button("End lockdown")).toBeUndefined();
  api.mockResolvedValueOnce(Response.json(unlocked));
  await act(async () => button("Retry status")!.click());
  await qualityWait();
  expect(button("Emergency lockdown")).toBeDefined();
});

it("opens lockdown incident reports on demand, navigates history and retries failed reads", async () => {
  const report = {
    id: "incident",
    startedAt: new Date().toISOString(),
    startedBy: "Taylor",
    state: "active",
    until: locked.until,
    extensions: 1,
    moderators: 2,
    sessions: 2,
    pending: 1,
    blocked: { login: 1, export: 2 },
    recovery: { suspend: 1 },
  };
  let offline = false;
  api.mockImplementation(async (_method: string, url: string) => {
    if (url === lockdownPath) return Response.json(locked);
    if (offline) throw new Error("Unavailable");
    const latest = url === lockdownPath + "/incidents?offset=0";
    return Response.json({
      report: latest
        ? report
        : { ...report, state: "expired", blocked: {}, recovery: {} },
      more: latest,
    });
  });
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  expect(api).toHaveBeenCalledTimes(1);
  await act(async () => button("Incident reports")!.click());
  await qualityWait();
  expect(container.textContent).toContain("Started by Taylor");
  expect(container.textContent).toContain("Blocked requests (3)");
  expect(container.textContent).toContain("Recovery actions (1)");
  expect(container.textContent).toContain("Moderator suspensions");
  await act(async () => button("Older incident")!.click());
  await qualityWait();
  expect(container.textContent).toContain("Expired automatically");
  expect(container.textContent).toContain("None recorded");
  expect(button("Older incident")).toBeUndefined();
  offline = true;
  await act(async () => button("Newer incident")!.click());
  await qualityWait();
  expect(container.textContent).toContain("Could not load the incident report");
  expect(container.textContent).not.toContain("Expired automatically");
  expect(button("End lockdown")).toBeDefined();
  offline = false;
  await act(async () => button("Retry report")!.click());
  await qualityWait();
  expect(container.textContent).toContain("Blocked requests (3)");
  await act(async () => button("Hide reports")!.click());
  expect(container.textContent).not.toContain("Started by Taylor");
});

it("refreshes lockdown alerts over an admin-only signal, falls back to polling and cleans up", async () => {
  const close = vi.fn();
  class FakeSource {
    static latest: FakeSource;
    onmessage?: () => void;
    onerror?: () => void;
    close = close;
    constructor(readonly url: string) {
      FakeSource.latest = this;
    }
  }
  vi.stubGlobal("EventSource", FakeSource);
  const alert = {
    id: "started", kind: "start", occurredAt: new Date().toISOString(),
    deadline: locked.until,
  };
  let current = { ...locked, alerts: [alert], mailEnabled: false };
  api.mockImplementation(async () => Response.json(current));
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  const stream = FakeSource.latest;
  expect(stream.url).toBe(lockdownPath + "/events");
  expect(container.textContent).toContain("Panel alerts only");
  current = {
    ...current, mailEnabled: true,
    alerts: [{ ...alert, id:"spike", kind:"spike" }, alert],
  };
  await act(async () => stream.onmessage?.());
  await qualityWait();
  expect(container.textContent).toContain("Live updates");
  expect(container.textContent).toContain("Staff email configured");
  expect(container.textContent).toContain("10 requests blocked in 60 seconds");
  await act(async () => button("Earlier alerts")!.click());
  expect(container.textContent).toContain("Emergency lockdown started");
  await act(async () => stream.onerror?.());
  expect(container.textContent).toContain("Checking every 30 seconds");
  expect(button("End lockdown")).toBeDefined();
  await act(async () => root.render(null));
  expect(close).toHaveBeenCalledOnce();
});

const pendingLockdown = {
  id: "event-1",
  kind: "spike",
  occurredAt: new Date(Date.now() - 20 * 60000).toISOString(),
  dueAt: new Date(Date.now() - 5 * 60000).toISOString(),
  overdue: true,
};
const needsAck = {
  ...locked,
  alerts: [pendingLockdown],
  pendingAlerts: { total: 1, items: [pendingLockdown] },
};
it("confirms a specific overdue lockdown alert and shows the team acknowledgment without releasing lockdown", async () => {
  let acknowledged = false;
  api.mockImplementation(async (method: string) => {
    if (method === "POST") {
      acknowledged = true;
      return Response.json({ acknowledged: true });
    }
    return Response.json(
      acknowledged
        ? {
            ...locked,
            alerts: [
              {
                ...pendingLockdown,
                acknowledgedBy: "Jordan",
                acknowledgedAt: new Date().toISOString(),
              },
            ],
            pendingAlerts: { total: 0, items: [] },
          }
        : needsAck
    );
  });
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  expect(container.textContent).toContain("Critical alerts to acknowledge (1)");
  expect(container.textContent).toContain("Overdue since");
  await act(async () => button("Acknowledge")!.click());
  expect(container.textContent).toContain("leaves lockdown unchanged");
  await act(async () => button("Cancel")!.click());
  expect(api.mock.calls.some(([method]) => method === "POST")).toBe(false);
  await act(async () => button("Acknowledge")!.click());
  await act(async () => button("Confirm acknowledgment")!.click());
  await qualityWait();
  expect(api).toHaveBeenCalledWith(
    "POST",
    lockdownPath + "/alerts/event-1/acknowledge",
    { confirmed: true }
  );
  expect(container.textContent).toContain("Acknowledged by Jordan");
  expect(container.textContent).not.toContain("Critical alerts to acknowledge");
  expect(button("End lockdown")).toBeDefined();
});

it("keeps old lockdown alerts visible outside recent history and refreshes after a competing acknowledgment", async () => {
  let claimed = false;
  api.mockImplementation(async (method: string) => {
    if (method === "POST") {
      claimed = true;
      throw new Error("409: Already acknowledged");
    }
    return Response.json({
      ...unlocked,
      alerts: [],
      pendingAlerts: claimed ? { total: 0, items: [] } : needsAck.pendingAlerts,
    });
  });
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  await act(async () => button("Acknowledge")!.click());
  await act(async () => button("Confirm acknowledgment")!.click());
  await qualityWait();
  expect(container.textContent).toContain("no longer available");
  expect(container.textContent).not.toContain("acknowledged for the team");
  expect(button("Acknowledge")).toBeUndefined();
  expect(button("Emergency lockdown")).toBeDefined();
});

const followUpPath = lockdownPath + "/follow-ups";
const taskItem = {
  id: "task",
  incidentId: "incident",
  incidentAt: new Date(Date.now() - 3600000).toISOString(),
  revision: "original",
  action: "Audit remaining session grants",
  owner: "Jordan",
  ownerId: "me",
  ownerEligible: true,
  mine: true,
  dueAt: new Date(Date.now() - 50000).toISOString(),
  overdue: true,
  completedAt: null,
};
const taskOwners = [
  { id: "me", username: "Jordan", mine: true },
  { id: "peer", username: "Sam", mine: false },
];
it("opens incident follow-ups from a report and validates the owner, local deadline and action", async () => {
  api.mockImplementation(async (method: string, url: string) => {
    if (method === "POST") return Response.json({ id: "task" });
    if (url === lockdownPath) return Response.json(unlocked);
    if (url.startsWith(followUpPath))
      return Response.json({ items: [], owners: taskOwners, more: false });
    return Response.json({
      report: {
        id: "incident",
        state: "expired",
        startedAt: taskItem.incidentAt,
        until: taskItem.dueAt,
        extensions: 0,
        sessions: 1,
        pending: 0,
        moderators: 1,
        blocked: {},
        recovery: {},
      },
      more: false,
    });
  });
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  await act(async () => button("Incident reports")!.click());
  await qualityWait();
  await act(async () => button("Manage follow-ups")!.click());
  await qualityWait();
  await act(async () => button("Add follow-up")!.click());
  expect(button("Save follow-up")!.disabled).toBe(true);
  await auditInput(container.querySelector("textarea")!, taskItem.action);
  await auditInput(container.querySelector("select")!, "peer");
  await auditInput(accessInput("Deadline"), "2020-01-01T10:30");
  expect(button("Save follow-up")!.disabled).toBe(true);
  await auditInput(accessInput("Deadline"), "2099-01-01T10:30");
  await act(async () => button("Save follow-up")!.click());
  await qualityWait();
  expect(api).toHaveBeenCalledWith("POST", followUpPath, {
    operation: "create",
    ownerId: "peer",
    action: taskItem.action,
    incidentId: "incident",
    dueAt: new Date("2099-01-01T10:30").toISOString(),
  });
  expect(container.textContent).toContain("Follow-up saved");
});

it("handles a stale follow-up transfer, preserves the overdue deadline and checks task ownership", async () => {
  let item = taskItem;
  api.mockImplementation(async (method: string, url: string) => {
    if (url === lockdownPath)
      return Response.json({
        ...unlocked,
        followUps: { open: 1, unassigned: 0, overdue: 1 },
      });
    if (method === "POST") {
      item = {
        ...item,
        mine: false,
        ownerId: "peer",
        owner: "Sam",
        revision: "changed",
      };
      throw new Error("409: Task changed");
    }
    return Response.json({ items: [item], owners: taskOwners, more: false });
  });
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  expect(container.textContent).toContain("1 overdue");
  await act(async () => button("View tasks")!.click());
  await qualityWait();
  expect(button("Mark complete")).toBeDefined();
  await act(async () => button("Edit follow-up")!.click());
  expect(button("Save follow-up")!.disabled).toBe(true);
  await auditInput(container.querySelector("select")!, "peer");
  await act(async () => button("Save follow-up")!.click());
  await qualityWait();
  expect(api).toHaveBeenCalledWith("POST", followUpPath, {
    operation: "update",
    action: taskItem.action,
    ownerId: "peer",
    dueAt: taskItem.dueAt,
    id: "task",
    revision: "original",
  });
  expect(container.textContent).toContain("Task changed");
  expect(button("Mark complete")).toBeUndefined();
});

it("requires a completion note before closing a follow-up from the shared queue", async () => {
  let done = false;
  api.mockImplementation(async (method: string, url: string) => {
    if (url === lockdownPath)
      return Response.json({
        ...unlocked,
        followUps: { open: done ? 0 : 1, unassigned: 0, overdue: 0 },
      });
    if (method === "POST") {
      done = true;
      return Response.json({});
    }
    return Response.json({
      items: done ? [] : [taskItem],
      owners: taskOwners,
      more: false,
    });
  });
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  await act(async () => button("View tasks")!.click());
  await qualityWait();
  await act(async () => button("Mark complete")!.click());
  expect(button("Confirm completion")!.disabled).toBe(true);
  await auditInput(
    container.querySelector("textarea")!,
    "Checked remaining grants"
  );
  await act(async () => button("Confirm completion")!.click());
  await qualityWait();
  expect(api).toHaveBeenCalledWith("POST", followUpPath, {
    operation: "complete",
    id: "task",
    revision: "original",
    outcome: "Checked remaining grants",
  });
  expect(container.textContent).toContain("Follow-up completed");
  expect(button("Mark complete")).toBeUndefined();
});

const submission = {
  id: "attempt",
  submittedAt: taskItem.dueAt,
  submittedBy: "Sam",
  outcome: "Checked privileged sessions",
  canReview: true,
  decision: null,
};
async function openHighRiskTask(
  item: object,
  pending = false,
  owners = taskOwners
) {
  api.mockImplementation(async (method: string, url: string) => {
    if (url === lockdownPath)
      return Response.json({
        ...unlocked,
        followUps: {
          open: 1,
          overdue: 1,
          unassigned: 0,
          awaitingReview: pending ? 1 : 0,
        },
      });
    if (method === "POST") return Response.json({});
    return Response.json({
      items: [{ ...taskItem, highRisk: true, ...item }],
      owners,
      more: false,
    });
  });
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  await act(async () => button("View tasks")!.click());
  await qualityWait();
}

it("lets a super admin flag an existing task as high risk without changing the deadline", async () => {
  await openHighRiskTask({ highRisk: false });
  await act(async () => button("Edit follow-up")!.click());
  await act(async () => accessInput("High risk").click());
  await act(async () => button("Save follow-up")!.click());
  await qualityWait();
  expect(api).toHaveBeenCalledWith(
    "POST",
    followUpPath,
    expect.objectContaining({
      operation: "update",
      highRisk: true,
      dueAt: taskItem.dueAt,
    })
  );
});

it("keeps high-risk tasks flagged and submits the owner's revised outcome for review", async () => {
  await openHighRiskTask({
    review: {
      ...submission,
      decision: "changes",
      canReview: false,
      submittedBy: "Jordan",
      reviewedBy: "Sam",
      reviewedAt: taskItem.dueAt,
      note: "Check expired grants too",
    },
  });
  expect(container.textContent).toContain("Check expired grants too");
  expect(button("Mark complete")).toBeUndefined();
  await act(async () => button("Edit follow-up")!.click());
  expect(accessInput("High risk").disabled).toBe(true);
  await act(async () => button("Cancel")!.click());
  await act(async () => button("Submit for review")!.click());
  await auditInput(
    container.querySelector("textarea")!,
    "Checked expired grants"
  );
  await act(async () => button("Confirm submission")!.click());
  await qualityWait();
  expect(api).toHaveBeenCalledWith("POST", followUpPath, {
    operation: "submit",
    id: "task",
    revision: "original",
    outcome: "Checked expired grants",
  });
  expect(container.textContent).toContain("Submitted for independent review");
});

it("shows waiting owners the need for a second admin without offering a bypass", async () => {
  await openHighRiskTask(
    { review: { ...submission, canReview: false, withoutReviewer: true, submittedBy: "Jordan" } },
    true,
    [taskOwners[0]]
  );
  expect(container.textContent).toContain("1 awaiting review");
  expect(container.textContent).toContain("Another eligible super admin");
  for (const label of [
    "Edit follow-up",
    "Mark complete",
    "Review completion",
    "Submit for review",
  ])
    expect(button(label)).toBeUndefined();
});

it.each([true, false])(
  "requires an explicit independent decision and a note, owner eligible %s",
  async (eligible) => {
    await openHighRiskTask(
      {
        mine: false,
        ownerId: "peer",
        owner: "Sam",
        ownerEligible: eligible,
        review: submission,
      },
      true
    );
    await act(async () => button("Review completion")!.click());
    expect(container.textContent).toContain(submission.outcome);
    expect(accessInput("Approve completion").disabled).toBe(!eligible);
    const note = "Reviewed all session records";
    await auditInput(container.querySelector("textarea")!, note);
    expect(button("Confirm review")!.disabled).toBe(true);
    await act(async () =>
      accessInput(eligible ? "Approve completion" : "Request changes").click()
    );
    await act(async () =>
      button(
        eligible ? "Approve and close" : "Confirm request for changes"
      )!.click()
    );
    await qualityWait();
    expect(api).toHaveBeenCalledWith("POST", followUpPath, {
      operation: "review",
      id: "task",
      revision: "original",
      reviewId: "attempt",
      decision: eligible ? "approve" : "changes",
      confirmed: true,
      note,
    });
  }
);

const previousReview = {
  ...submission,
  id: "first",
  submittedBy: null,
  outcome: "Initial session checks",
  decision: "changes",
  reviewedAt: taskItem.dueAt,
  reviewedBy: "Jordan",
  note: "Also inspect temporary grants",
};
const reviewUrl = followUpPath + "/task/reviews?revision=original&offset=";
const historySection = () =>
  container.querySelector('section[aria-label="Review history"]')!;
async function historyClick(label: string) {
  await act(async () => button(label)!.click());
  await qualityWait();
}

it("loads review history on demand in chronological pages with local times and former staff", async () => {
  await openHighRiskTask({ review: submission, mine: false }, true);
  expect(api.mock.calls.some(([, url]) => url.includes("/reviews?"))).toBe(
    false
  );
  expect(button("View review history")!.getAttribute("aria-expanded")).toBe(
    "false"
  );
  const firstPage = {
    items: Array.from({ length: 5 }, (_, i) => ({
      ...previousReview,
      id: String(i),
      outcome: "Initial session checks " + (i + 1),
    })),
    more: true,
  };
  api.mockResolvedValueOnce(Response.json(firstPage));
  await historyClick("View review history");
  expect(api).toHaveBeenLastCalledWith(
    "GET",
    reviewUrl + "0",
    undefined,
    expect.anything()
  );
  expect(historySection().textContent).toContain("Former staff");
  expect(historySection().textContent).toContain(
    new Date(taskItem.dueAt).toLocaleString()
  );
  expect(historySection().textContent).toMatch(
    /Submission 1.*Initial session checks 1.*Changes requested.*Jordan.*Also inspect temporary grants.*Submission 2/
  );
  expect(historySection().querySelectorAll("time")).toHaveLength(10);
  api.mockResolvedValueOnce(
    Response.json({ items: [submission], more: false })
  );
  await historyClick("Later submissions");
  expect(api).toHaveBeenLastCalledWith(
    "GET",
    reviewUrl + "5",
    undefined,
    expect.anything()
  );
  expect(historySection().textContent).toContain("Submission 6");
  expect(historySection().textContent).toContain("Awaiting independent review");
  expect(historySection().textContent).not.toContain(previousReview.outcome);
  expect(button("Later submissions")).toBeUndefined();
  api.mockResolvedValueOnce(Response.json(firstPage));
  await historyClick("Earlier submissions");
  expect(historySection().textContent).toContain("Submission 1");
  await historyClick("Hide review history");
  expect(container.textContent).not.toContain(previousReview.note);
  expect(container.textContent).toContain(submission.outcome);
});

it("keeps the active review and draft while inspecting review history and retrying errors", async () => {
  await openHighRiskTask({ review: submission, mine: false }, true);
  await historyClick("Review completion");
  const draft = "Waiting for the reviewer notes";
  await auditInput(container.querySelector("textarea")!, draft);
  await act(async () => accessInput("Request changes").click());
  api.mockRejectedValueOnce(new Error("503: internal details"));
  await historyClick("View review history");
  expect(historySection().textContent).toContain(
    "Unable to load review history"
  );
  expect(container.textContent).not.toContain("internal details");
  api.mockResolvedValueOnce(
    Response.json({ items: [previousReview, submission], more: false })
  );
  await historyClick("Retry history");
  expect(historySection().textContent).toContain(previousReview.note);
  expect(container.textContent).toContain("Latest submission");
  await historyClick("Hide review history");
  expect(container.querySelector("textarea")!.value).toBe(draft);
  expect(button("Confirm request for changes")!.disabled).toBe(false);
  expect(api.mock.calls.some(([method]) => method === "POST")).toBe(false);
});

it("flags stale review history and clears it after the task revision changes", async () => {
  await openHighRiskTask({ review: submission }, true);
  api.mockRejectedValueOnce(new Error("409: changed"));
  await historyClick("View review history");
  expect(historySection().textContent).toContain("Refresh the task list");
  expect(button("Retry history")).toBeUndefined();
  api.mockResolvedValueOnce(
    Response.json({
      items: [
        {
          ...taskItem,
          revision: "new",
          highRisk: true,
          review: previousReview,
        },
      ],
      owners: taskOwners,
      more: false,
    })
  );
  await historyClick("Refresh tasks");
  expect(button("View review history")!.getAttribute("aria-expanded")).toBe(
    "false"
  );
  expect(container.textContent).not.toContain("Refresh the task list");
  expect(container.textContent).toContain(previousReview.note);
});

it("shows approved review history on a completed follow-up in the incident report", async () => {
  const approved = {
    ...submission,
    decision: "approve",
    reviewedBy: "Jordan",
    reviewedAt: taskItem.dueAt,
    note: "Final review confirmed",
    canReview: false,
  };
  api.mockImplementation(async (_method: string, url: string) => {
    if (url === lockdownPath) return Response.json(unlocked);
    if (url.startsWith(reviewUrl))
      return Response.json({ items: [previousReview, approved], more: false });
    if (url.startsWith(followUpPath))
      return Response.json({
        items: [
          {
            ...taskItem,
            highRisk: true,
            review: approved,
            completedAt: approved.reviewedAt,
          },
        ],
        owners: taskOwners,
        more: false,
      });
    return Response.json({
      report: {
        id: "incident",
        state: "expired",
        startedAt: taskItem.incidentAt,
        until: taskItem.dueAt,
        extensions: 0,
        sessions: 1,
        pending: 0,
        moderators: 1,
        blocked: {},
        recovery: {},
      },
      more: false,
    });
  });
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  await historyClick("Incident reports");
  await historyClick("Manage follow-ups");
  await historyClick("View review history");
  expect(historySection().textContent).toMatch(
    /Changes requested.*Submission 2.*Approved and closed.*Final review confirmed/
  );
  expect(button("Review completion")).toBeUndefined();
  expect(button("Edit follow-up")).toBeUndefined();
});

const turnaroundUrl = followUpPath + "/turnaround?days=";
const reviewMetrics = {
  asOf: taskItem.dueAt,
  days: 30,
  pending: 3,
  longPending: 2,
  overdue: 1,
  oldestSeconds: 93600,
  approvals: 4,
  slowApprovals: 1,
  changes: 5,
  repeated: 2,
  medianSeconds: 5400,
  medianApprovalSeconds: 7200,
};
const emptyMetrics = {
  ...reviewMetrics,
  pending: 0,
  longPending: 0,
  overdue: 0,
  oldestSeconds: null,
  approvals: 0,
  changes: 0,
  slowApprovals: 0,
  repeated: 0,
  medianSeconds: null,
  medianApprovalSeconds: null,
};
async function openTurnaround(getReport: (days: number) => object, open = 3) {
  api.mockImplementation(async (method: string, url: string) => {
    if (url === lockdownPath)
      return Response.json({
        ...unlocked,
        followUps: { open, overdue: 0, unassigned: 0, awaitingReview: open },
      });
    if (url.startsWith(turnaroundUrl)) {
      const days = Number(url.split("=")[1]);
      return Response.json({ ...getReport(days), days });
    }
    if (method === "POST") return Response.json({});
    const pending = url.includes("queue=pending");
    const repeated = url.includes("queue=repeated");
    return Response.json({
      items: [
        {
          ...taskItem,
          mine: false,
          owner: "Sam",
          ownerId: "peer",
          highRisk: true,
          overdue: false,
          review: pending
            ? submission
            : {
                ...submission,
                decision: "approve",
                reviewedBy: "Jordan",
                reviewedAt: taskItem.dueAt,
                note: "Checked all the changes",
                canReview: false,
              },
          completedAt: pending ? null : taskItem.dueAt,
          ...(repeated
            ? { changeRequests: 3 }
            : { reviewSeconds: pending ? 93600 : 86400 }),
        },
      ],
      owners: taskOwners,
      more: false,
    });
  });
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  expect(api.mock.calls.some(([, url]) => url.startsWith(turnaroundUrl))).toBe(
    false
  );
  await historyClick("Review turnaround");
}

it("opens turnaround metrics even when the queue is empty and handles failed reads", async () => {
  let offline = true;
  await openTurnaround(() => {
    if (offline) throw new Error("503: private diagnostic");
    return emptyMetrics;
  }, 0);
  expect(container.textContent).toContain("Unable to load review turnaround");
  expect(container.textContent).not.toContain("private diagnostic");
  offline = false;
  await historyClick("Refresh metrics");
  expect(container.textContent).toContain("No submissions awaiting review");
  expect(container.textContent).toContain("No decisions in this period");
  expect(button("Slow approvals")).toBeUndefined();
  expect(button("Repeated returns")).toBeUndefined();
  await historyClick("Hide turnaround");
  expect(container.textContent).not.toContain("High-risk review turnaround");
});

it("scopes turnaround lists to the selected period and keeps closed tasks read-only", async () => {
  await openTurnaround((days) =>
    days === 7
      ? { ...reviewMetrics, changes: 1, repeated: 0, medianSeconds: 25 }
      : reviewMetrics
  );
  expect(button("30 days")!.getAttribute("aria-pressed")).toBe("true");
  expect(container.textContent).toContain("1h 30m");
  expect(container.textContent).toContain("2 of 3");
  expect(container.textContent).toContain("1 of 4");
  expect(container.textContent).toContain("2 tasks returned at least twice");
  await historyClick("Repeated returns");
  expect(api).toHaveBeenLastCalledWith(
    "GET",
    followUpPath + "?offset=0&queue=repeated&days=30",
    undefined,
    expect.anything()
  );
  expect(container.textContent).toContain("3 requests for changes in 30 days");
  expect(button("View review history")).toBeDefined();
  expect(button("Edit follow-up")).toBeUndefined();
  await historyClick("7 days");
  expect(container.textContent).not.toContain(taskItem.action);
  expect(container.textContent).toContain("<1 min");
  expect(button("Repeated returns")).toBeUndefined();
  await historyClick("Slow approvals");
  expect(api).toHaveBeenLastCalledWith(
    "GET",
    followUpPath + "?offset=0&queue=slowApprovals&days=7",
    undefined,
    expect.anything()
  );
  expect(container.textContent).toContain("Approved after 1d");
  expect(button("Review completion")).toBeUndefined();
  await historyClick("90 days");
  expect(api).toHaveBeenLastCalledWith(
    "GET",
    turnaroundUrl + "90",
    undefined,
    expect.anything()
  );
});

it("allows an independent review from turnaround and refreshes metrics after the decision", async () => {
  let updated = false;
  await openTurnaround(() =>
    updated
      ? { ...reviewMetrics, pending: 2, longPending: 1, approvals: 5 }
      : reviewMetrics
  );
  await historyClick("View pending reviews");
  expect(container.textContent).toContain("Waiting for 1d 2h");
  await historyClick("Review completion");
  expect(button("7 days")!.disabled).toBe(true);
  expect(button("Slow approvals")!.disabled).toBe(true);
  await act(async () => accessInput("Approve completion").click());
  await auditInput(
    container.querySelector("textarea")!,
    "Verified the audit records"
  );
  updated = true;
  await historyClick("Approve and close");
  expect(api).toHaveBeenCalledWith(
    "POST",
    followUpPath,
    expect.objectContaining({
      operation: "review",
      reviewId: submission.id,
      decision: "approve",
    })
  );
  expect(
    api.mock.calls.filter(([, url]) => url === turnaroundUrl + "30")
  ).toHaveLength(2);
  expect(container.textContent).toContain("1 of 2");
  expect(button("7 days")!.disabled).toBe(false);
});

it("shows personal escalations without email and clears the notice when the reviewer returns the submission", async () => {
  let pending = true;
  api.mockImplementation(async (method: string, url: string) => {
    if (url === lockdownPath)
      return Response.json({
        ...unlocked,
        mailEnabled: false,
        followUps: {
          open: 1,
          overdue: 0,
          unassigned: 0,
          awaitingReview: pending ? 1 : 0,
          escalatedForYou: pending ? 1 : 0,
        },
      });
    if (method === "POST") {
      pending = false;
      return Response.json({});
    }
    return Response.json({
      items: pending
        ? [
            {
              ...taskItem,
              highRisk: true,
              review: submission,
              owner: "Sam",
              ownerId: "peer",
              mine: false,
              overdue: false,
              reviewSeconds: 93600,
            },
          ]
        : [],
      owners: taskOwners,
      more: false,
    });
  });
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  expect(container.textContent).toContain(
    "1 high-risk submission waiting 24h or more"
  );
  expect(container.textContent).toContain("Staff email is off");
  expect(
    api.mock.calls.some(([, url]) => url.includes("queue=escalated"))
  ).toBe(false);
  await historyClick("View escalations");
  expect(api).toHaveBeenLastCalledWith(
    "GET",
    followUpPath + "?offset=0&queue=escalated",
    undefined,
    expect.anything()
  );
  expect(container.textContent).toContain("Escalated reviews · Oldest first");
  expect(container.textContent).toContain("Waiting for 1d 2h");
  await historyClick("Review completion");
  await act(async () => accessInput("Request changes").click());
  await auditInput(
    container.querySelector("textarea")!,
    "Please check temporary grants"
  );
  await historyClick("Confirm request for changes");
  expect(api).toHaveBeenCalledWith(
    "POST",
    followUpPath,
    expect.objectContaining({ decision: "changes", reviewId: submission.id })
  );
  expect(container.textContent).toContain(
    "No escalated reviews waiting for you"
  );
  expect(container.textContent).not.toContain("waiting 24h or more");
  expect(button("Review completion")).toBeUndefined();
  await historyClick("Hide escalations");
  expect(button("View escalations")).toBeUndefined();
});
it("keeps other admins' escalations out of the submitter notification", async () => {
  api.mockImplementation(async () =>
    Response.json({
      ...unlocked,
      mailEnabled: true,
      followUps: {
        open: 3,
        overdue: 1,
        unassigned: 0,
        awaitingReview: 3,
        escalatedForYou: 0,
      },
    })
  );
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  expect(container.textContent).toContain("3 awaiting review");
  expect(button("View escalations")).toBeUndefined();
  expect(button("Review turnaround")).toBeDefined();
});

it("shows missing reviewer coverage immediately without email and clears the blocked list on recovery", async () => {
  let blocked = true;
  api.mockImplementation(async (_method: string, url: string) => {
    if (url === lockdownPath)
      return Response.json({
        ...unlocked,
        mailEnabled: false,
        followUps: {
          open: 1,
          overdue: 0,
          unassigned: 0,
          awaitingReview: 1,
          escalatedForYou: 0,
          withoutReviewer: blocked ? 1 : 0,
        },
      });
    return Response.json({
      items: blocked
        ? [
            {
              ...taskItem,
              overdue: false,
              highRisk: true,
              reviewSeconds: 120,
              review: {
                ...submission,
                submittedBy: "Jordan",
                canReview: false,
                withoutReviewer: true,
              },
            },
          ]
        : [],
      owners: taskOwners,
      more: false,
    });
  });
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  expect(container.textContent).toContain(
    "1 high-risk submission without an independent reviewer"
  );
  expect(container.textContent).toContain("two-step sign-in");
  expect(container.textContent).toContain("Staff email is off");
  expect(button("View escalations")).toBeUndefined();
  expect(container.textContent).not.toContain(taskItem.action);
  await historyClick("View blocked reviews");
  expect(api).toHaveBeenLastCalledWith(
    "GET",
    followUpPath + "?offset=0&queue=uncovered",
    undefined,
    expect.anything()
  );
  expect(container.textContent).toContain("Blocked reviews · Oldest first");
  expect(container.textContent).toContain("Waiting for 2 min");
  expect(button("View review history")).toBeDefined();
  expect(button("Edit follow-up")).toBeUndefined();
  expect(button("Review completion")).toBeUndefined();
  blocked = false;
  await historyClick("Refresh tasks");
  expect(container.textContent).not.toContain(
    "without an independent reviewer"
  );
  expect(container.textContent).not.toContain("Blocked reviews");
  expect(container.textContent).toContain("1 awaiting review");
  expect(api.mock.calls.some(([method]) => method === "POST")).toBe(false);
});

it("splits pending and decided turnaround by reviewer coverage and labels unknown time", async () => {
  await openTurnaround((days) => ({
    ...reviewMetrics,
    pendingCoverage: {
      coveredSeconds: 3600,
      blockedSeconds: 1800,
      untrackedSeconds: 0,
      gapCount: 1,
    },
    decisionCoverage: {
      coveredSeconds: 10800,
      blockedSeconds: days === 30 ? 7200 : 0,
      untrackedSeconds: 900,
      gapCount: days === 30 ? 2 : 0,
    },
  }));
  expect(container.textContent).toMatch(
    /1 recorded gap.*Without a reviewer30 min.*With a reviewer1h.*Untracked0s/
  );
  expect(container.textContent).toMatch(
    /2 recorded gaps.*Without a reviewer2h.*With a reviewer3h.*Untracked15 min/
  );
  await historyClick("7 days");
  expect(container.textContent).toMatch(
    /0 recorded gaps.*Without a reviewer0s/
  );
  expect(container.textContent).not.toContain("2 recorded gaps");
});

it("shows ongoing and earlier gaps in review history and labels pre-tracking submissions", async () => {
  await openHighRiskTask({ review: submission, mine: false }, true);
  const start = taskItem.incidentAt;
  const end = taskItem.dueAt;
  api.mockResolvedValueOnce(
    Response.json({
      items: [
        {
          ...previousReview,
          coverage: {
            trackedFrom: null,
            coveredSeconds: 0,
            untrackedSeconds: 120,
            blockedSeconds: 0,
            gaps: [],
            gapCount: 0,
          },
        },
        {
          ...submission,
          coverage: {
            trackedFrom: start,
            coveredSeconds: 120,
            blockedSeconds: 300,
            untrackedSeconds: 90,
            gapCount: 2,
            gaps: [
              { startedAt: start, endedAt: end },
              { startedAt: end, endedAt: null },
            ],
          },
        },
      ],
      more: false,
    })
  );
  await historyClick("View review history");
  expect(historySection().textContent).toContain(
    "Coverage was not tracked for this submission. Total wait 2 min."
  );
  expect(historySection().textContent).toContain("Tracking began");
  const details = historySection().querySelector("details")!;
  await act(async () => details.querySelector("summary")!.click());
  expect(details.open).toBe(true);
  expect(details.textContent).toContain(new Date(start).toLocaleString());
  expect(details.textContent).toContain("to now");
  expect(details.querySelectorAll("li")).toHaveLength(2);
  expect(historySection().textContent).toContain("Without a reviewer5 min");
  expect(historySection().textContent).toContain("With a reviewer2 min");
});

const emptyWeeks = () =>
  Array.from({ length: 8 }, (_, i) => ({
    weekStart: new Date(Date.UTC(2026, 9, 26 + 7 * i))
      .toISOString()
      .slice(0, 10),
    medianSeconds: null as number | null,
    decisions: 0,
    blockedSeconds: 0,
    coveredSeconds: 0,
    blockedShare: null as number | null,
    untrackedSeconds: 0,
  }));

const weeklyPanel = () =>
  container.querySelector('[aria-label="Weekly review trends"]')!;

it("compares weekly waits and counts only tracked weeks when reporting recurring coverage gaps", async () => {
  const weeks = emptyWeeks();
  weeks[4].untrackedSeconds = 7200;
  Object.assign(weeks[5], { blockedShare: 1, blockedSeconds: 120 });
  Object.assign(weeks[6], {
    decisions: 2,
    medianSeconds: 3600,
    blockedShare: 0,
    coveredSeconds: 7200,
  });
  Object.assign(weeks[7], {
    decisions: 3,
    medianSeconds: 5400,
    blockedShare: 0.25,
    coveredSeconds: 10800,
    blockedSeconds: 3600,
    untrackedSeconds: 1800,
  });
  await openTurnaround(() => ({ ...reviewMetrics, weeks }));
  expect(weeklyPanel().textContent).toContain(
    "1h 30m, 30 min longer than the previous week"
  );
  expect(weeklyPanel().textContent).toContain("2 of 3 tracked weeks had a gap");
  const details = weeklyPanel().querySelector("details")!;
  const calls = api.mock.calls.length;
  await act(async () => details.querySelector("summary")!.click());
  expect(details.open).toBe(true);
  expect(api.mock.calls).toHaveLength(calls);
  const rows = details.querySelectorAll("tbody tr");
  expect(rows).toHaveLength(8);
  expect(rows[0].textContent).toContain("No wait");
  expect(rows[4].textContent).toContain("2h untracked");
  expect(rows[4].textContent).not.toContain("%");
  expect(rows[5].textContent).toContain("0 decisions—100%");
  expect(rows[6].textContent).toContain("0%0s of 2h");
  expect(rows[7].querySelector("time")?.dateTime).toBe("2026-12-14");
  expect(rows[7].textContent).toContain(
    "3 decisions1h 30m25%1h of 4h30 min untracked"
  );
  weeks[7].medianSeconds = 1200;
  await historyClick("Refresh metrics");
  expect(weeklyPanel().textContent).toContain("20 min, 40 min shorter");
});

it("keeps empty weekly trends distinct from missing coverage and skips unsupported comparisons", async () => {
  const weeks = emptyWeeks();
  await openTurnaround(() => ({ ...emptyMetrics, weeks }), 0);
  expect(weeklyPanel().textContent).toContain("No review waits or decisions");
  expect(weeklyPanel().querySelector("table")).toBeNull();
  Object.assign(weeks[7], {
    decisions: 1,
    medianSeconds: 1800,
    untrackedSeconds: 1800,
  });
  await historyClick("Refresh metrics");
  expect(weeklyPanel().textContent).toContain("requires decisions in both");
  expect(weeklyPanel().textContent).toContain(
    "No reviewer coverage was recorded"
  );
  expect(weeklyPanel().textContent).not.toContain("%");
  expect(weeklyPanel().textContent).not.toContain("shorter");
});

const drillRow = {
  id: "first",
  taskId: "task",
  revision: "original",
  action: "Review weekend grants",
  submissionNumber: 7,
  submittedAt: "2026-12-13T23:00:00Z",
  decision: "changes",
  decisionSeconds: 14400,
  coveredSeconds: 3600,
  blockedSeconds: 7200,
  untrackedSeconds: 0,
};
const drillUrl = followUpPath + "/weekly-reviews?weekStart=2026-12-14&metric=";
async function openWeeklyTable() {
  const weeks = emptyWeeks();
  Object.assign(weeks[7], {
    decisions: 1,
    medianSeconds: 14400,
    blockedShare: 2 / 3,
    coveredSeconds: 3600,
    blockedSeconds: 7200,
  });
  await openTurnaround(() => ({ ...reviewMetrics, weeks }));
  await act(async () => weeklyPanel().querySelector("summary")!.click());
  await qualityWait();
  expect(api.mock.calls.some(([, url]) => url.includes("weekly-reviews"))).toBe(
    false
  );
}
async function clickWeek(label: string) {
  const target = weeklyPanel().querySelector<HTMLButtonElement>(
    '[aria-label="' + label + ' for week of 2026-12-14"]'
  )!;
  await act(async () => target.click());
  await qualityWait();
  return target;
}
it("opens weekly decisions on demand and highlights the correct submission on a later history page", async () => {
  await openWeeklyTable();
  api.mockResolvedValueOnce(Response.json({ items: [drillRow], more: true }));
  const trigger = await clickWeek("Decisions");
  expect(api).toHaveBeenLastCalledWith(
    "GET",
    drillUrl + "decisions&offset=0",
    undefined,
    expect.anything()
  );
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(weeklyPanel().textContent).toContain("Changes requested after 4h");
  expect(weeklyPanel().textContent).toContain("Wait during this week · 3h");
  expect(weeklyPanel().textContent).not.toContain(previousReview.note);
  api.mockResolvedValueOnce(
    Response.json({
      items: [{ ...previousReview, id: "other" }, previousReview],
      more: false,
    })
  );
  await historyClick("View review history");
  expect(api).toHaveBeenLastCalledWith(
    "GET",
    reviewUrl + "5",
    undefined,
    expect.anything()
  );
  expect(historySection().textContent).toContain(
    "Submission 7 · Selected review"
  );
  expect(historySection().textContent).not.toContain("Submission 6 · Selected");
  expect(button("Review completion")).toBeUndefined();
  api.mockResolvedValueOnce(Response.json({ items: [], more: false }));
  await historyClick("More reviews");
  expect(api).toHaveBeenLastCalledWith(
    "GET",
    drillUrl + "decisions&offset=5",
    undefined,
    expect.anything()
  );
  expect(weeklyPanel().textContent).toContain("No matching reviews");
  expect(weeklyPanel().textContent).not.toContain(previousReview.note);
  api.mockResolvedValueOnce(
    Response.json({
      items: [{ ...drillRow, decision: null, decisionSeconds: null }],
      more: false,
    })
  );
  await clickWeek("Blocked reviews");
  expect(api).toHaveBeenLastCalledWith(
    "GET",
    drillUrl + "blocked&offset=0",
    undefined,
    expect.anything()
  );
  expect(weeklyPanel().textContent).toContain("Still waiting at week’s end");
  expect(weeklyPanel().textContent).toContain("Blocked 2h");
  api.mockRejectedValueOnce(new Error("409: Task changed"));
  await historyClick("View review history");
  expect(historySection().textContent).toContain("Refresh the weekly list");
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  await historyClick("Close list");
  expect(weeklyPanel().textContent).not.toContain(drillRow.action);
  expect(api.mock.calls.some(([method]) => method === "POST")).toBe(false);
});

it("retries weekly list errors and drops drill-down data when the comparison closes", async () => {
  await openWeeklyTable();
  api.mockRejectedValueOnce(new Error("503: offline"));
  await clickWeek("All waits");
  expect(weeklyPanel().textContent).toContain("Unable to load weekly reviews");
  api.mockResolvedValueOnce(Response.json({ items: [drillRow], more: false }));
  await historyClick("Refresh weekly list");
  expect(api).toHaveBeenLastCalledWith(
    "GET",
    drillUrl + "waits&offset=0",
    undefined,
    expect.anything()
  );
  expect(weeklyPanel().textContent).toContain(drillRow.action);
  await act(async () => weeklyPanel().querySelector("summary")!.click());
  await qualityWait();
  expect(weeklyPanel().textContent).not.toContain(drillRow.action);
});

it("shows a weekly trend alert without staff email or open tasks and opens the comparison directly", async () => {
  const weeks = emptyWeeks();
  Object.assign(weeks[6], {
    decisions: 3,
    medianSeconds: 14400,
    blockedSeconds: 7200,
    blockedShare: 0.5,
    coveredSeconds: 7200,
  });
  Object.assign(weeks[7], {
    decisions: 3,
    medianSeconds: 18000,
    blockedSeconds: 3600,
    blockedShare: 0.25,
    coveredSeconds: 10800,
  });
  const alert = {
    weekStart: weeks[7].weekStart,
    slower: true,
    recurringGaps: true,
  };
  api.mockImplementation(async (_method: string, url: string) =>
    Response.json(
      url === lockdownPath
        ? {
            ...unlocked,
            mailEnabled: false,
            followUps: { open: 0 },
            reviewTrendAlert: alert,
          }
        : { ...reviewMetrics, weeks }
    )
  );
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  expect(container.textContent).toContain(
    "Weekly review alert · Week of 2026-12-14 UTC"
  );
  expect(container.textContent).toContain("at least 25% and 1 hour");
  expect(container.textContent).toContain("at least 3 decisions");
  expect(container.textContent).toContain(
    "independent reviewer in both of the last two complete weeks"
  );
  expect(container.textContent).toContain("Staff email is off");
  expect(weeklyPanel()).toBeNull();
  await historyClick("View weekly trends");
  expect(weeklyPanel().querySelector("details")?.open).toBe(true);
  expect(weeklyPanel().textContent).toContain("1h longer");
  expect(
    weeklyPanel().querySelector(
      '[aria-label="Blocked reviews for week of 2026-12-14"]'
    )
  ).toBeTruthy();
  expect(
    api.mock.calls.some(
      ([method, url]) => method !== "GET" || url.includes("weekly-reviews")
    )
  ).toBe(false);
  await historyClick("Hide turnaround");
  expect(weeklyPanel()).toBeNull();
});
it("keeps a weekly coverage warning separate from current shortages and slow decisions", async () => {
  api.mockResolvedValueOnce(
    Response.json({
      ...unlocked,
      mailEnabled: true,
      followUps: { open: 1, withoutReviewer: 0 },
      reviewTrendAlert: {
        weekStart: "2026-12-14",
        slower: false,
        recurringGaps: true,
      },
    })
  );
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  expect(container.textContent).toContain(
    "independent reviewer in both of the last two complete weeks"
  );
  expect(container.textContent).not.toContain("Median time to a decision rose");
  expect(button("View blocked reviews")).toBeUndefined();
  expect(button("View weekly trends")).toBeDefined();
});

const trendDefaults = {
  decisions: 3,
  increasePercent: 25,
  increaseHours: 1,
  coverageWeeks: 2,
  blockedPercent: 0,
};
const weeklySaveUrl = followUpPath + "/trend-thresholds";
async function setupThresholds(mode: "normal" | "stale" | "locked" = "normal") {
  const weeks = emptyWeeks();
  Object.assign(weeks[6], {
    decisions: 3,
    medianSeconds: 14400,
    blockedShare: 0.4,
  });
  Object.assign(weeks[7], {
    decisions: 3,
    medianSeconds: 18000,
    blockedShare: 0.25,
  });
  let settings = { revision: "first", thresholds: trendDefaults };
  api.mockImplementation(async (method: string, url: string, body: any) => {
    if (url === lockdownPath)
      return Response.json({
        ...(mode === "locked" ? locked : unlocked),
        followUps: { open: 0 },
        mailEnabled: true,
        trendSettings: settings,
      });
    if (url === weeklySaveUrl && method === "POST") {
      if (mode === "stale") {
        settings = {
          revision: "second",
          thresholds: { ...trendDefaults, decisions: 6 },
        };
        throw new Error("409: Changed");
      }
      settings = { revision: "new", thresholds: body.thresholds };
      return Response.json(settings);
    }
    return Response.json({ ...emptyMetrics, weeks });
  });
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  await historyClick("Review turnaround");
  await historyClick("Weekly alert thresholds");
}
const thresholdForm = () => container.querySelector("form")!;
const thresholdInput = (i: number) =>
  thresholdForm().querySelectorAll<HTMLInputElement>('input[type="number"]')[i];
const toggleConfirm = async () =>
  act(async () =>
    thresholdForm()
      .querySelector<HTMLInputElement>('input[type="checkbox"]')!
      .click()
  );
const setThreshold = async (i: number, value: string) =>
  act(async () => {
    const input = thresholdInput(i);
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
it("shows weekly impact locally even when only one alert reason disappears", async () => {
  await setupThresholds();
  const impact = () =>
    thresholdForm().querySelector('[aria-label="Weekly alert impact"]')!;
  const calls = api.mock.calls.length;
  await setThreshold(4, "26");
  expect(impact().querySelector("dl")?.textContent).toContain(
    "Current1 alertProposed1 alert"
  );
  expect(impact().textContent).toContain("0 added · 0 stopped");
  expect(impact().textContent).toContain(
    "no longer flag recurring coverage gaps in 1 week"
  );
  await act(async () => impact().querySelector("summary")!.click());
  const rows = impact().querySelectorAll("tbody tr");
  expect(rows).toHaveLength(8);
  expect(rows[0].querySelector("time")?.dateTime).toBe("2026-12-14");
  expect(rows[0].textContent).toContain("Gap warning removed");
  expect(rows[7].textContent).toContain("Insufficient data");
  await setThreshold(0, "5");
  expect(impact().textContent).toContain("0 added · 1 stopped");
  await setThreshold(4, "0");
  await setThreshold(0, "3");
  expect(impact().textContent).not.toContain("Gap warning removed");
  await setThreshold(0, "");
  expect(impact()).toBeNull();
  expect(api.mock.calls).toHaveLength(calls);
});
it("previews weekly alerts, validates edits, resets confirmation and saves only explicit changes", async () => {
  await setupThresholds();
  expect(thresholdForm().textContent).toContain(
    "Slower decisions would trigger"
  );
  expect(thresholdForm().textContent).toContain(
    "Recurring coverage gaps would trigger"
  );
  expect(button("Save thresholds")!.disabled).toBe(true);
  await setThreshold(4, "");
  expect(thresholdForm().textContent).toContain("Enter whole numbers");
  await setThreshold(4, "26");
  expect(thresholdForm().textContent).not.toContain(
    "Recurring coverage gaps would trigger"
  );
  await toggleConfirm();
  expect(button("Save thresholds")!.disabled).toBe(false);
  await setThreshold(0, "5");
  expect(thresholdForm().textContent).toContain("No alert would trigger");
  expect(button("Save thresholds")!.disabled).toBe(true);
  await toggleConfirm();
  await historyClick("Save thresholds");
  expect(api).toHaveBeenCalledWith("POST", weeklySaveUrl, {
    thresholds: { ...trendDefaults, decisions: 5, blockedPercent: 26 },
    revision: "first",
    confirmed: true,
  });
  expect(container.textContent).toContain("Weekly alert thresholds saved");
  await historyClick("Weekly alert thresholds");
  expect(thresholdInput(0).value).toBe("5");
  await historyClick("Restore defaults");
  expect(thresholdInput(0).value).toBe("3");
  expect(button("Save thresholds")!.disabled).toBe(true);
  await historyClick("Cancel");
  expect(api.mock.calls.filter(([method]) => method === "POST")).toHaveLength(
    1
  );
});
it("reloads weekly thresholds after concurrent edits and requires fresh confirmation", async () => {
  await setupThresholds("stale");
  await setThreshold(0, "4");
  await toggleConfirm();
  await historyClick("Save thresholds");
  expect(thresholdForm().textContent).toContain("Another admin changed");
  expect(thresholdInput(0).value).toBe("4");
  await historyClick("Reload saved values");
  expect(thresholdInput(0).value).toBe("6");
  expect(button("Save thresholds")!.disabled).toBe(true);
});
it("allows preview but prevents weekly threshold saves during emergency lockdown", async () => {
  await setupThresholds("locked");
  await setThreshold(3, "4");
  expect(thresholdForm().textContent).toContain("Saving is paused");
  expect(button("Save thresholds")!.disabled).toBe(true);
  expect(api.mock.calls.some(([method]) => method === "POST")).toBe(false);
});

const trendLogUrl = weeklySaveUrl + "/history?offset=";
const rollbackAction = weeklySaveUrl + "/rollback";
const trendEntry = {
  id: "change-1",
  administrator: "Jordan",
  at: "2026-12-01T12:34:56.000Z",
  rollbackOf: null,
  before: { ...trendDefaults, decisions: 7 },
  after: trendDefaults,
};
async function openTrendLog(
  mode: "normal" | "stale" | "locked" | "offline" = "normal"
) {
  let settings = { revision: "first", thresholds: trendDefaults };
  let items: object[] = [trendEntry];
  let offline = mode === "offline";
  const weeks = emptyWeeks();
  Object.assign(weeks[6], { medianSeconds: 14400, decisions: 3 });
  Object.assign(weeks[7], { medianSeconds: 18000, decisions: 3 });
  api.mockImplementation(async (method: string, url: string) => {
    if (url === lockdownPath)
      return Response.json({
        ...(mode === "locked" ? locked : unlocked),
        followUps: { open: 0 },
        trendSettings: settings,
      });
    if (url.startsWith(turnaroundUrl))
      return Response.json({ ...emptyMetrics, weeks });
    if (url === trendLogUrl + "0") {
      if (offline) {
        offline = false;
        throw new Error("503: unavailable");
      }
      return Response.json({ items, revision: settings.revision, more: true });
    }
    if (url === trendLogUrl + "5")
      return Response.json({
        items: [null],
        revision: settings.revision,
        more: false,
      });
    if (url === rollbackAction && method === "POST") {
      if (mode === "stale") {
        settings = {
          revision: "changed",
          thresholds: { ...trendDefaults, decisions: 4 },
        };
        throw new Error("409: stale");
      }
      settings = { revision: "second", thresholds: trendEntry.before };
      items = [
        {
          ...trendEntry,
          id: "change-2",
          rollbackOf: trendEntry.id,
          administrator: "Alex",
          before: trendDefaults,
          after: trendEntry.before,
        },
        trendEntry,
      ];
      return Response.json(settings);
    }
    throw new Error("Unexpected request");
  });
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  await historyClick("Review turnaround");
  expect(api.mock.calls.some(([, url]) => url.startsWith(trendLogUrl))).toBe(
    false
  );
  await historyClick("Threshold history");
}
it("shows weekly threshold history with attribution and previews all five values before a confirmed rollback", async () => {
  await openTrendLog();
  expect(container.textContent).toContain("Changed by Jordan");
  expect(container.textContent).toContain(
    new Date(trendEntry.at).toLocaleString()
  );
  const table = container.querySelector(
    '[aria-label="Threshold change history"] table'
  )!;
  expect(table.textContent).toContain("BeforeAfter");
  expect(table.textContent).toContain("Decisions per week73");
  expect(table.querySelectorAll("tbody tr")).toHaveLength(1);
  await historyClick("Review rollback");
  expect(
    thresholdForm().querySelector("table")!.querySelectorAll("tbody tr")
  ).toHaveLength(5);
  const impact = thresholdForm().querySelector(
    '[aria-label="Weekly alert impact"]'
  )!;
  expect(impact.textContent).toContain("0 added · 1 stopped");
  expect(impact.querySelector("dl")?.textContent).toContain(
    "ProposedInsufficient data"
  );
  expect(thresholdForm().textContent).toContain("Decisions per week37");
  expect(thresholdForm().textContent).toContain("No alert would trigger");
  expect(button("Confirm rollback")!.disabled).toBe(true);
  await toggleConfirm();
  await historyClick("Back to history");
  expect(api.mock.calls.some(([method]) => method === "POST")).toBe(false);
  await historyClick("Review rollback");
  expect(button("Confirm rollback")!.disabled).toBe(true);
  await toggleConfirm();
  await historyClick("Confirm rollback");
  expect(api).toHaveBeenCalledWith("POST", rollbackAction, {
    revision: "first",
    changeId: trendEntry.id,
    confirmed: true,
  });
  expect(container.textContent).toContain("Earlier thresholds restored");
  expect(container.textContent).toContain("Rolled back by Alex");
  expect(container.textContent).toContain(
    "The earlier values are already active"
  );
});
it("requires fresh review after a weekly threshold rollback conflict", async () => {
  await openTrendLog("stale");
  await historyClick("Review rollback");
  await toggleConfirm();
  await historyClick("Confirm rollback");
  expect(container.textContent).toContain(
    "Return to history and review the rollback again"
  );
  expect(button("Confirm rollback")!.disabled).toBe(true);
  await historyClick("Back to history");
  await historyClick("Review rollback");
  expect(thresholdForm().textContent).toContain("Decisions per week47");
  expect(button("Confirm rollback")!.disabled).toBe(true);
});
it("allows weekly threshold history reads under lockdown but blocks rollback", async () => {
  await openTrendLog("locked");
  expect(container.textContent).toContain("Changed by Jordan");
  expect(button("Review rollback")!.disabled).toBe(true);
});
it("retries weekly threshold history, pages and drops closed history", async () => {
  await openTrendLog("offline");
  expect(container.textContent).toContain("Unable to load changes");
  await historyClick("Refresh history");
  await historyClick("Older changes");
  expect(api).toHaveBeenLastCalledWith(
    "GET",
    trendLogUrl + "5",
    undefined,
    expect.anything()
  );
  expect(container.textContent).toContain("unavailable for rollback");
  expect(button("Review rollback")).toBeUndefined();
  await historyClick("Newer changes");
  expect(container.textContent).toContain("Changed by Jordan");
  await historyClick("Close history");
  expect(container.textContent).not.toContain("Changed by Jordan");
});

it("warns before creating a high-risk follow-up and only acknowledges the gap through the explicit save action", async () => {
  api.mockImplementation(async (method: string, url: string) => {
    if (method === "POST") return Response.json({ id: "task" });
    if (url === lockdownPath) return Response.json(unlocked);
    if (url.startsWith(followUpPath))
      return Response.json({ items: [], owners: [taskOwners[0]], more: false });
    return Response.json({
      report: {
        id: "incident",
        state: "expired",
        startedAt: taskItem.incidentAt,
        until: taskItem.dueAt,
        extensions: 0,
        sessions: 1,
        pending: 0,
        moderators: 1,
        blocked: {},
        recovery: {},
      },
      more: false,
    });
  });
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  await historyClick("Incident reports");
  await historyClick("Manage follow-ups");
  await historyClick("Add follow-up");
  await auditInput(container.querySelector("textarea")!, taskItem.action);
  await auditInput(container.querySelector("select")!, "me");
  await auditInput(accessInput("Deadline"), "2099-01-01T10:30");
  expect(button("Recheck availability")).toBeUndefined();
  await act(async () => accessInput("High risk").click());
  expect(container.textContent).toContain(
    "No independent reviewer is eligible"
  );
  expect(container.textContent).toContain("two-step sign-in");
  expect(button("Save follow-up")).toBeUndefined();
  expect(api.mock.calls.some(([method]) => method === "POST")).toBe(false);
  await historyClick("Save without a reviewer");
  expect(api).toHaveBeenCalledWith(
    "POST",
    followUpPath,
    expect.objectContaining({
      operation: "create",
      highRisk: true,
      ownerId: "me",
      acknowledgeNoReviewer: true,
    })
  );
});

it("preserves the high-risk draft on a failed roster check and clears the warning once a peer is eligible", async () => {
  const owners = taskOwners.slice(0, 1);
  await openHighRiskTask({ highRisk: false }, false, owners);
  await historyClick("Edit follow-up");
  await act(async () => accessInput("High risk").click());
  const text = "Check the recovery session record";
  await auditInput(container.querySelector("textarea")!, text);
  api.mockRejectedValueOnce(new Error("503: offline"));
  await historyClick("Recheck availability");
  expect(container.textContent).toContain(
    "Could not check reviewer availability"
  );
  expect(button("Save follow-up")!.disabled).toBe(true);
  expect(container.querySelector("textarea")!.value).toBe(text);
  owners.push(taskOwners[1]);
  await historyClick("Recheck availability");
  expect(container.textContent).toContain("1 eligible independent reviewer");
  expect(button("Save without a reviewer")).toBeUndefined();
  await historyClick("Save follow-up");
  expect(api).toHaveBeenCalledWith("POST", followUpPath, {
    operation: "update",
    highRisk: true,
    ownerId: "me",
    action: text,
    dueAt: taskItem.dueAt,
    id: taskItem.id,
    revision: taskItem.revision,
  });
});

it("keeps a submission after late reviewer loss and never retries the write automatically", async () => {
  const owners = [...taskOwners];
  await openHighRiskTask({}, false, owners);
  await historyClick("Submit for review");
  const outcome = "Reviewed all session removals";
  await auditInput(container.querySelector("textarea")!, outcome);
  owners.pop();
  api.mockRejectedValueOnce(
    Object.assign(new Error("409: No independent reviewer"), {
      code: "REVIEWER_UNAVAILABLE",
    })
  );
  await historyClick("Confirm submission");
  expect(container.textContent).toContain("Reviewer availability changed");
  expect(container.textContent).toContain("pauses edits and reassignment");
  expect(container.querySelector("textarea")!.value).toBe(outcome);
  expect(api.mock.calls.filter(([method]) => method === "POST")).toHaveLength(
    1
  );
  await historyClick("Submit and wait for review");
  expect(api).toHaveBeenCalledWith("POST", followUpPath, {
    operation: "submit",
    id: taskItem.id,
    revision: taskItem.revision,
    outcome,
    acknowledgeNoReviewer: true,
  });
});

const readinessPath = followUpPath + "/readiness";
const readinessSnapshot = {
  asOf: "2026-12-21T12:00:00Z",
  staffMailEnabled: true,
  emergencyStatus: "ready",
  emergencies: [{
    startedAt: "2026-12-16T12:00:00Z", restoredAt: "2026-12-17T15:00:00Z",
    notices: [
      {stage:"alert",sentAt:"2026-12-16T12:05:00Z",failures:1,lastFailedAt:"2026-12-16T12:00:01Z"},
      {stage:"reminder",sentAt:"2026-12-17T12:00:00Z",failures:0,lastFailedAt:null},
      {stage:"recovery",sentAt:"2026-12-17T15:00:10Z",failures:0,lastFailedAt:null}
    ]
  }],
  shortages: [{
    level: "warning", escalated: true, eligible: 2,
    startedAt: "2026-12-20T12:00:00Z", occurredAt: "2026-12-21T12:00:00Z",
    sentAt: ["2026-12-21T12:00:05Z", "2026-12-21T12:00:07Z"]
  }],
  pending: 1,
  atRisk: 2,
  blocked: 0,
  reviewers: [
    {
      username: "Jordan",
      mine: true,
      owned: 2,
      solePending: 0,
      soleUpcoming: 0,
    },
    { username: "Sam", mine: false, owned: 0, solePending: 1, soleUpcoming: 1 },
  ],
};
it("shows reviewer readiness on demand, warns about sole reviewers and opens at-risk tasks", async () => {
  api.mockImplementation(async (_method: string, url: string) => {
    if (url === lockdownPath)
      return Response.json({
        ...unlocked,
        followUps: { open: 2, awaitingReview: 1 },
      });
    if (url === readinessPath) return Response.json(readinessSnapshot);
    if (url === followUpPath + "?offset=0&queue=atRisk")
      return Response.json({
        items: [{ ...taskItem, highRisk: true, eligibleReviewers: 1 }],
        owners: taskOwners,
        more: false,
      });
    throw new Error("Unexpected query");
  });
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  expect(api.mock.calls.some(([, url]) => url === readinessPath)).toBe(false);
  await historyClick("Reviewer readiness");
  expect(container.textContent).toContain("Jordan (you)");
  expect(container.textContent).toContain("Reviewer shortage history");
  expect(container.textContent).toContain("Emergency operator alerts · Configured");
  expect(container.textContent).toContain("1 failed attempt");
  expect(container.textContent).toContain("First admin returned");
  expect(container.textContent).toContain("24-hour reminder");
  expect(container.textContent).toContain("Recovery notice");
  expect(container.querySelector('time[datetime="2026-12-17T15:00:10Z"]')).toBeTruthy();
  expect(container.textContent).toContain("No backup reviewer · Escalated");
  expect(container.textContent).toContain("2 emails accepted");
  expect(container.querySelector('time[datetime="2026-12-21T12:00:07Z"]')).toBeTruthy();
  expect(container.textContent).toContain("1 pending review would be blocked");
  expect(container.textContent).toContain("1 unsubmitted task would lose");
  expect(container.textContent).toContain("Emergency action can still proceed");
  expect(button("Blocked reviews")?.disabled).toBe(true);
  await historyClick("At-risk tasks");
  expect(container.textContent).toContain("Only one independent reviewer");
  await historyClick("Edit follow-up");
  expect(button("Refresh readiness")!.disabled).toBe(true);
  expect(button("Awaiting review")!.disabled).toBe(true);
  await historyClick("Cancel");
  expect(button("Refresh readiness")!.disabled).toBe(false);
  expect(api.mock.calls.every(([method]) => method === "GET")).toBe(true);
});
it("keeps reviewer readiness available on a single-admin team and hides stale staff data on refresh failure", async () => {
  let offline = false;
  let recovered = false;
  api.mockImplementation(async (_method: string, url: string) => {
    if (url === lockdownPath)
      return Response.json({ ...unlocked, followUps: { open: 0 } });
    if (url === readinessPath) {
      if (offline) throw new Error("503: unavailable");
      return Response.json(
        recovered
          ? readinessSnapshot
          : {
              ...readinessSnapshot,
              staffMailEnabled: false,
              emergencyStatus: "unset",
              emergencies: [],
              shortages: [],
              pending: 0,
              atRisk: 0,
              reviewers: [{ ...readinessSnapshot.reviewers[0], owned: 0 }],
            }
      );
    }
    throw new Error("Unexpected query");
  });
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  await historyClick("Reviewer readiness");
  expect(container.textContent).toContain("No independent review is possible");
  expect(container.textContent).toContain("Restore coverage");
  expect(container.textContent).toContain("Staff email is disabled");
  expect(container.textContent).toContain("No shortages recorded yet");
  expect(container.textContent).toContain("No contact set");
  expect(container.textContent).toContain("configure a monitored emergency mailbox");
  expect(container.textContent).toContain("complete two-step sign-in");
  offline = true;
  await historyClick("Refresh readiness");
  expect(container.textContent).toContain("Unable to check reviewer readiness");
  expect(container.textContent).not.toContain("Jordan (you)");
  offline = false;
  recovered = true;
  await historyClick("Refresh readiness");
  expect(container.textContent).toContain("1 pending review would be blocked");
  expect(container.textContent).not.toContain(
    "No independent review is possible"
  );
});

const testEmailUrl = readinessPath + "/test-email";
async function openEmergencyMailTest(mode: "success" | "failure" | "locked") {
  let attempted = false;
  api.mockImplementation(async (method: string, url: string) => {
    if (url === lockdownPath)
      return Response.json({
        ...(mode === "locked" ? locked : unlocked),
        followUps: { open: 0 },
      });
    if (url === testEmailUrl && method === "POST") {
      attempted = true;
      if (mode === "failure")
        throw Object.assign(new Error("provider error mail@example.org"), {
          status: 502,
        });
      return Response.json({ outcome: "accepted" });
    }
    if (url === readinessPath) {
      const accepted = attempted && mode === "success";
      return Response.json({
        ...readinessSnapshot,
        emergencyHealth: {
          lastAlertAcceptedAt: "2026-12-17T15:00:10Z",
          lastAlertFailedAt: "2026-12-16T12:00:01Z",
          lastTestAcceptedAt: accepted ? "2026-12-21T12:00:01Z" : null,
          lastTestFailedAt:
            attempted && !accepted ? "2026-12-21T12:00:01Z" : null,
          due: !accepted,
          retryAt: attempted ? "2026-12-21T12:15:00Z" : null,
          tests: attempted
            ? [
                {
                  administrator: "Casey",
                  startedAt: readinessSnapshot.asOf,
                  finishedAt: "2026-12-21T12:00:01Z",
                  outcome: accepted ? "accepted" : "failed",
                },
              ]
            : [],
        },
      });
    }
    throw new Error("Unexpected request");
  });
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  await historyClick("Reviewer readiness");
}
it("confirms a synthetic operator email once and refreshes acceptance, actor and cooldown", async () => {
  await openEmergencyMailTest("success");
  expect(container.textContent).toContain("Test due");
  expect(container.textContent).toContain("Test every 30 days");
  expect(container.textContent).toContain("No tests recorded");
  await historyClick("Test operator email");
  expect(container.textContent).toContain("15 minutes");
  await historyClick("Cancel test");
  expect(api.mock.calls.every(([method]) => method === "GET")).toBe(true);
  await historyClick("Test operator email");
  await historyClick("Confirm test email");
  expect(api.mock.calls.filter(([method]) => method === "POST")).toEqual([
    ["POST", testEmailUrl, { confirmed: true }],
  ]);
  expect(container.textContent).toContain("The provider accepted the test");
  expect(container.textContent).toContain("Casey");
  expect(container.textContent).toContain("Next test available");
  expect(container.textContent).not.toContain("Test due");
  expect(button("Test operator email")).toBeUndefined();
});
it("shows test failure without disclosing provider details or repeating the send", async () => {
  await openEmergencyMailTest("failure");
  await historyClick("Test operator email");
  await historyClick("Confirm test email");
  expect(container.textContent).toContain(
    "Test delivery could not be confirmed"
  );
  expect(container.textContent).not.toContain("mail@example.org");
  expect(container.textContent).toContain("Test due");
  expect(container.textContent).toContain("Next test available");
  await historyClick("Refresh readiness");
  expect(api.mock.calls.filter(([method]) => method === "POST")).toHaveLength(
    1
  );
});
it("keeps operator mail history readable and tests unavailable during lockdown", async () => {
  await openEmergencyMailTest("locked");
  expect(container.textContent).toContain(
    "Email tests are paused during lockdown"
  );
  expect(button("Test operator email")).toBeUndefined();
  expect(container.textContent).toContain("Recent email tests");
});

it("matches receipt codes to the test reference, clears errors and shows confirmation attribution", async () => {
  const testId = "b13daaaa-88ca-4feb-8019-cee78e189500";
  const receiptUrl = readinessPath + "/confirm-receipt";
  const code = "RCPT-ABCD-EFGH-JKLM-NPQR";
  let attempts = 0,
    confirmed = false;
  api.mockImplementation(async (method: string, url: string, data?: any) => {
    if (url === lockdownPath)
      return Response.json({ ...unlocked, followUps: { open: 0 } });
    if (url === receiptUrl && method === "POST") {
      attempts++;
      if (data.code !== code)
        throw Object.assign(new Error("private provider text"), {
          status: 422,
        });
      confirmed = true;
      return Response.json({ outcome: "confirmed" });
    }
    if (url === readinessPath)
      return Response.json({
        ...readinessSnapshot,
        emergencyHealth: {
          lastAlertAcceptedAt: null,
          lastAlertFailedAt: null,
          lastTestAcceptedAt: readinessSnapshot.asOf,
          lastTestFailedAt: null,
          lastConfirmedAt: confirmed ? "2026-12-21T12:02:00Z" : null,
          retryAt: "2026-12-21T12:15:00Z",
          due: false,
          tests: [
            {
              id: testId,
              startedAt: readinessSnapshot.asOf,
              finishedAt: readinessSnapshot.asOf,
              outcome: confirmed ? "confirmed" : "accepted",
              administrator: "Casey",
              attemptsRemaining: confirmed ? null : 5 - attempts,
              receiptExpiresAt: "2026-12-21T12:30:00Z",
              confirmedAt: confirmed ? "2026-12-21T12:02:00Z" : null,
              confirmedBy: confirmed ? "Jordan" : null,
            },
          ],
        },
      });
    throw new Error("Unexpected request");
  });
  await render(React.createElement(AdminLockdown));
  await qualityWait();
  await historyClick("Reviewer readiness");
  const input = () =>
    container.querySelector<HTMLInputElement>("#receipt-" + testId);
  expect(container.textContent).toContain("Receipt code · B13DAAAA");
  expect(container.textContent).toContain("5 attempts left");
  expect(button("Confirm receipt")!.disabled).toBe(true);
  await auditInput(input()!, "123456");
  expect(button("Confirm receipt")!.disabled).toBe(true);
  await auditInput(input()!, "RCPT-ABCD-EFGH-JKLM-NPQS");
  await historyClick("Confirm receipt");
  expect(container.textContent).toContain("Incorrect receipt code");
  expect(container.textContent).toContain("4 attempts left");
  expect(input()!.value).toBe("");
  expect(container.textContent).not.toContain("private provider text");
  await auditInput(input()!, code);
  await historyClick("Confirm receipt");
  expect(api).toHaveBeenCalledWith("POST", receiptUrl, { testId, code });
  expect(attempts).toBe(2);
  expect(input()).toBeNull();
  expect(container.textContent).toContain("Confirmed by Jordan");
  expect(container.textContent).not.toContain(code);
  expect(container.textContent).not.toContain("Incorrect receipt code");
  expect(button("Test operator email")).toBeUndefined();
});
